// Copyright 2024 Northern.tech AS
//
//	Licensed under the Apache License, Version 2.0 (the "License");
//	you may not use this file except in compliance with the License.
//	You may obtain a copy of the License at
//
//	    http://www.apache.org/licenses/LICENSE-2.0
//
//	Unless required by applicable law or agreed to in writing, software
//	distributed under the License is distributed on an "AS IS" BASIS,
//	WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//	See the License for the specific language governing permissions and
//	limitations under the License.
package mongo

import (
	"context"
	"fmt"

	validation "github.com/go-ozzo/ozzo-validation/v4"
	"github.com/pkg/errors"

	"github.com/mendersoftware/mender-server/pkg/log"
	pkgmongo "github.com/mendersoftware/mender-server/pkg/mongo/v2"
	"github.com/mendersoftware/mender-server/pkg/mongo/v2/migrate"
)

const (
	DbVersion        = "2.0.0"
	DbMinimumVersion = "1.2.17"
	DefaultDbName    = "deployments"
)

type MigrationOption func(*migrationOptions)

type migrationOptions struct {
	BatchSize   int
	Concurrency int
}

func (opts migrationOptions) Validate() error {
	return validation.ValidateStruct(&opts,
		validation.Field(&opts.BatchSize, validation.Min(1)),
		validation.Field(&opts.Concurrency, validation.Min(1)),
	)
}

func initMigrationOptions(opts ...MigrationOption) migrationOptions {
	opt := migrationOptions{
		BatchSize:   100,
		Concurrency: 1,
	}
	for _, f := range opts {
		f(&opt)
	}
	return opt
}

func MigrateWithBatchSize(batchSize int) MigrationOption {
	return func(opt *migrationOptions) {
		opt.BatchSize = batchSize
	}
}

func MigrateWithConcurrency(concurrent int) MigrationOption {
	return func(opt *migrationOptions) {
		opt.Concurrency = concurrent
	}
}

func (mgo *DataStoreMongo) Migrate(
	ctx context.Context,
	version string,
	automigrate bool,
	opts ...MigrationOption,
) error {
	migrationOptions := initMigrationOptions(opts...)
	if err := migrationOptions.Validate(); err != nil {
		return fmt.Errorf("invalid migration options: %w", err)
	}

	l := log.FromContext(ctx)

	if automigrate {
		l.Infof("automigrate is ON, will apply migrations")
	} else {
		l.Infof("automigrate is OFF, will check db version compatibility")
	}

	l.Infof("migrating %s", mgo.database.Name())

	ver, err := migrate.NewVersion(version)
	if err != nil {
		return errors.Wrap(err, "failed to parse service version")
	}

	err = pkgmongo.ApplyMigrations(ctx, mgo.database, []pkgmongo.Migration{
		migration_2_0_0(migrationOptions),
	},
		pkgmongo.WithTargetVersion(*ver))
	if err != nil {
		return errors.Wrap(err, "failed to apply migrations")
	}

	return nil
}
