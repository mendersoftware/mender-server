// Copyright 2023 Northern.tech AS
//
//    Licensed under the Apache License, Version 2.0 (the "License");
//    you may not use this file except in compliance with the License.
//    You may obtain a copy of the License at
//
//        http://www.apache.org/licenses/LICENSE-2.0
//
//    Unless required by applicable law or agreed to in writing, software
//    distributed under the License is distributed on an "AS IS" BASIS,
//    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//    See the License for the specific language governing permissions and
//    limitations under the License.

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"time"

	validation "github.com/go-ozzo/ozzo-validation/v4"
	"github.com/sirupsen/logrus"
	"github.com/urfave/cli/v3"
	"golang.org/x/sys/unix"

	"github.com/mendersoftware/mender-server/pkg/config"
	"github.com/mendersoftware/mender-server/pkg/log"
	"github.com/mendersoftware/mender-server/pkg/version"

	"github.com/mendersoftware/mender-server/services/deployments/app"
	dconfig "github.com/mendersoftware/mender-server/services/deployments/config"
	"github.com/mendersoftware/mender-server/services/deployments/store/mongo"
)

var appVersion = version.Get()

func main() {
	doMain(os.Args)
}

func doMain(args []string) {

	var configPath string

	app := new(cli.Command)
	app.Usage = "Deployments Service"
	app.Version = appVersion.Version

	app.Flags = []cli.Flag{
		&cli.StringFlag{
			Name: "config",
			Usage: "Configuration `FILE`." +
				" Supports JSON, TOML, YAML and HCL formatted configs.",
			Destination: &configPath,
		},
		&cli.StringFlag{
			Name:  "log-level",
			Usage: "Log level to use",
			Value: "info",
			Validator: func(s string) error {
				_, err := logrus.ParseLevel(s)
				return err
			},
		},
	}

	app.Commands = []*cli.Command{
		{
			Name:  "server",
			Usage: "Run the service as a server",
			Flags: []cli.Flag{
				&cli.BoolFlag{
					Name:  "automigrate",
					Usage: "Run database migrations before starting.",
				},
			},

			Action: cmdServer,
		},
		{
			Name:  "migrate",
			Usage: "Run migrations and exit",
			Flags: []cli.Flag{
				&cli.StringFlag{
					// Exists for backward compatibility
					// Flag has no effect
					Name:   "tenant",
					Hidden: true,
				},
				&cli.IntFlag{
					Name:  "batch-size",
					Value: 100,
					Validator: func(i int) error {
						return validation.Validate(i, validation.Min(10))
					},
					Usage: "Batch size used for data migration",
				},
				&cli.IntFlag{
					Name:  "parallel",
					Value: 1,
					Validator: func(i int) error {
						return validation.Validate(i, validation.Min(1).ValidateEmpty())
					},
					Usage: "Maximum number of concurrent migration workers",
				},
			},
			Action: cmdMigrate,
		},
		{
			Name:  "storage-daemon",
			Usage: "Start storage daemon cleaning up expired objects from storage",
			Flags: []cli.Flag{
				&cli.DurationFlag{
					Name: "interval",
					Usage: "Time interval to run cleanup routine; " +
						"a value of 0 runs the daemon for one " +
						"iteration and terminates (cron mode).",
					Value: 0,
				},
				&cli.DurationFlag{
					Name: "time-jitter",
					Usage: "The time jitter added for expired links. " +
						"Links must be expired for `DURATION` " +
						"to be removed.",
					Value: time.Second * 3,
				},
			},
			Action: cmdStorageDaemon,
		},
		{
			Name:  "version",
			Usage: "Show version information",
			Flags: []cli.Flag{
				&cli.StringFlag{
					Name:  "output",
					Usage: "Output format <json|text>",
					Value: "text",
				},
			},
			Action: func(ctx context.Context, cmd *cli.Command) error {
				switch strings.ToLower(cmd.String("output")) {
				case "text":
					fmt.Print(appVersion)
				case "json":
					_ = json.NewEncoder(os.Stdout).Encode(appVersion)
				default:
					return fmt.Errorf("Unknown output format %q", cmd.String("output"))
				}
				return nil
			},
		},
	}

	app.Action = cmdServer
	app.Before = func(ctx context.Context, cmd *cli.Command) (context.Context, error) {
		if err := dconfig.Setup(configPath); err != nil {
			return ctx, err
		}
		if lvl, err := logrus.ParseLevel(cmd.String("log-level")); err != nil {
			return ctx, err
		} else {
			log.Log.SetLevel(lvl)
		}

		return ctx, nil
	}

	err := app.Run(context.Background(), args)
	if err != nil {
		log.NewEmpty().Fatal(err.Error())
	}
}

func cmdServer(ctx context.Context, cmd *cli.Command) error {
	l := log.New(log.Ctx{})

	l.Print("Deployments Service starting up")
	err := migrate(ctx, cmd.Bool("automigrate"))
	if err != nil {
		return err
	}

	setupContext, cancel := context.WithTimeout(
		context.Background(),
		time.Second*30,
	)
	err = RunServer(setupContext)
	cancel()
	if err != nil {
		return cli.Exit(err, 4)
	}

	return nil
}

func cmdMigrate(ctx context.Context, cmd *cli.Command) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	sigChan := make(chan os.Signal, 1)
	signal.Notify(sigChan, os.Interrupt, unix.SIGTERM)
	defer signal.Stop(sigChan)
	go func() {
		select {
		case <-sigChan:
			// Cancel gracefully on first signal; restore default
			// handling so a second signal kills the process.
			signal.Stop(sigChan)
			cancel()
		case <-ctx.Done():
		}
	}()
	return migrate(ctx, true,
		mongo.MigrateWithBatchSize(cmd.Int("batch-size")),
		mongo.MigrateWithConcurrency(cmd.Int("parallel")),
	)
}

func migrate(ctx context.Context, automigrate bool, opts ...mongo.MigrationOption) error {

	dbClient, err := mongo.NewMongoClient(ctx, config.Config)
	if err != nil {
		return cli.Exit(
			fmt.Sprintf("failed to connect to db: %v", err),
			3)
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second*5)
		defer cancel()
		_ = dbClient.Disconnect(ctx)
	}()

	dbVersion := mongo.DbVersion
	if !automigrate {
		dbVersion = mongo.DbMinimumVersion
	}

	ds := mongo.NewDataStoreMongoWithClient(dbClient)
	err = ds.Migrate(ctx, dbVersion, automigrate, opts...)
	if err != nil {
		return cli.Exit(
			fmt.Sprintf("failed to run migrations: %v", err),
			3)
	}

	return nil
}

func cmdStorageDaemon(ctx context.Context, cmd *cli.Command) error {
	objectStorage, err := SetupObjectStorage(ctx)
	if err != nil {
		return err
	}
	mgo, err := mongo.NewMongoClient(ctx, config.Config)
	if err != nil {
		return err
	}
	database := mongo.NewDataStoreMongoWithClient(mgo)
	app := app.NewDeployments(database, objectStorage, 0, false)
	return app.CleanupExpiredUploads(
		ctx,
		cmd.Duration("interval"),
		cmd.Duration("time-jitter"),
	)
}
