// Copyright 2026 Northern.tech AS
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
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/pkg/errors"
	"golang.org/x/sync/errgroup"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
	"go.mongodb.org/mongo-driver/v2/mongo/readpref"

	"github.com/mendersoftware/mender-server/pkg/log"
	pkgmongo "github.com/mendersoftware/mender-server/pkg/mongo/v2"
	"github.com/mendersoftware/mender-server/pkg/mongo/v2/migrate"
	"github.com/mendersoftware/mender-server/pkg/mongo/v2/migrate/utils"

	"github.com/mendersoftware/mender-server/services/deployments/model"
)

var _ pkgmongo.MigrationMajor = migration_2_0_0{}

type migration_2_0_0 migrationOptions

const legacyDbNamePrefix = "deployment_service"

type legacyReleaseExt struct {
	model.Release `bson:"inline"`
	// The legacy release used the name in the primary index
	LegacyName string `bson:"_id,omitempty"`
	TenantID   string `bson:"tenant_id"`
}

type legacyDeployment struct {
	Deployment `bson:",inline"`
	Stats      *model.Stats `bson:"stats,omitempty"`
}

func (m migration_2_0_0) listAndCheckLegacyDatabases(
	ctx context.Context,
	dbClient *mongo.Client,
) ([]string, error) {
	dbs, err := dbClient.ListDatabases(ctx,
		bson.M{"name": bson.M{"$regex": "^" + legacyDbNamePrefix}},
	)
	if err != nil {
		return nil, fmt.Errorf("failed to list existing databases: %w", err)
	}
	// Sort descending by size - processing from biggest to smallest to
	// increase load efficiency when using concurrent workers.
	slices.SortFunc(dbs.Databases, func(a, b mongo.DatabaseSpecification) int {
		if a.SizeOnDisk < b.SizeOnDisk {
			return 1
		} else if a.SizeOnDisk == b.SizeOnDisk {
			return 0
		}
		return -1
	})
	dbNames := make([]string, 0, len(dbs.Databases))
	for _, db := range dbs.Databases {
		legacyDB := dbClient.Database(db.Name)
		entries, err := migrate.GetDatabaseMigrationInfo(ctx, legacyDB)
		if err != nil {
			return nil, fmt.Errorf("[%s] failed to retrieve migration info: %w", db.Name, err)
		}
		if len(entries) == 0 {
			return nil, fmt.Errorf("[%s] database is missing migration info", db.Name)
		}
		last := slices.MaxFunc(entries, func(a, b migrate.MigrationEntry) int {
			if migrate.VersionIsLess(a.Version, b.Version) {
				return -1
			}
			return 1
		})
		if migrate.VersionIsLess(last.Version, m.MinimumVersion()) {
			return nil, fmt.Errorf(
				"[%s] database version %s is lower than minimum required "+
					"version %s. Please upgrade to mender-server v4.1 first",
				db.Name, last.Version, m.MinimumVersion(),
			)
		} else {
			dbNames = append(dbNames, db.Name)
		}
	}
	return dbNames, nil
}

//nolint:gocyclo
func (m migration_2_0_0) Up(ctx context.Context, db *mongo.Database, from migrate.Version) error {
	rootLogger := log.FromContext(ctx)
	var indexes = map[string][]mongo.IndexModel{
		CollectionDeployments: {
			{
				Keys: bson.D{ // Base sorting
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeploymentCreated, Value: -1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeploymentName, Value: "text"},
					{Key: StorageKeyDeploymentArtifactName, Value: "text"},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeploymentName, Value: 1},
					{Key: StorageKeyDeploymentCreated, Value: -1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeploymentStats + ".$**", Value: 1},
					{Key: StorageKeyDeploymentCreated, Value: -1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeploymentFinished, Value: 1},
					{Key: StorageKeyDeploymentCreated, Value: -1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeploymentStatus, Value: 1},
					{Key: StorageKeyDeploymentCreated, Value: -1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeploymentConstructorChecksum, Value: 1},
				},
				Options: options.Index().
					SetUnique(true).
					SetPartialFilterExpression(bson.M{
						StorageKeyDeploymentFinished: nil,
					}),
			},
		},
		CollectionDevices: {
			{
				// First index imposes correctness.
				// Some APIs assume there is only one device deployment per device for
				// a given deployment.
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeviceDeploymentDeploymentID, Value: 1},
					{Key: StorageKeyDeviceDeploymentDeviceId, Value: 1},
				},
				Options: options.Index().
					SetPartialFilterExpression(bson.D{
						{Key: StorageKeyDeviceDeploymentDeleted, Value: nil},
					}).
					SetUnique(true),
			},
			{
				// Full index to check for pre-existing deployments for device
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeviceDeploymentDeviceId, Value: 1},
					{Key: StorageKeyDeviceDeploymentDeploymentID, Value: 1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeviceDeploymentActive, Value: 1},
					{Key: StorageKeyDeviceDeploymentDeviceId, Value: 1},
					{Key: StorageKeyDeviceDeploymentCreated, Value: -1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeviceDeploymentDeploymentID, Value: 1},
					{Key: StorageKeyDeviceDeploymentStatus, Value: 1},
					{Key: StorageKeyDeviceDeploymentFinished, Value: -1},
				},
				Options: options.Index().
					SetPartialFilterExpression(bson.D{
						{Key: StorageKeyDeviceDeploymentDeleted, Value: nil},
					}),
			},
			{
				// For listing deployments for device
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyDeviceDeploymentDeviceId, Value: 1},
					{Key: StorageKeyDeviceDeploymentCreated, Value: -1},
				},
			},
		},
		CollectionReleases: {
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyReleaseArtifactsId, Value: 1},
					// WARN: (enterprise) manifest model needs a face-lift 🗿
				},
				Options: options.Index().
					SetUnique(true).
					SetPartialFilterExpression(bson.D{
						{Key: StorageKeyReleaseArtifactsId, Value: bson.D{
							{Key: "$exists", Value: true},
						}},
					}),
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyReleaseName, Value: 1},
				},
				Options: options.Index().
					SetUnique(true),
			},
			{
				Keys: bson.D{ // Base sorting by newest
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyReleaseCreated, Value: -1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyReleaseTags, Value: 1},
					{Key: StorageKeyReleaseCreated, Value: -1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyReleaseArtifactsUpdateTypes, Value: 1},
					{Key: StorageKeyReleaseCreated, Value: -1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyReleaseArtifactsCount, Value: 1},
					{Key: StorageKeyReleaseCreated, Value: -1},
				},
			},
		},
		CollectionUploadIntents: {
			{Keys: bson.D{
				{Key: "status", Value: 1},
				{Key: "expire", Value: 1},
			}},
		},
		// CollectionSettings only use primary index (tenant ID)
	}
	for _, coll := range []string{
		CollectionDeployments,
		CollectionDevices,
		CollectionReleases,
		CollectionSettings,
		CollectionUploadIntents,
	} {
		err := db.CreateCollection(ctx, coll)
		if err != nil {
			return fmt.Errorf("failed to create collection: %w", err)
		}
		if indexModels, ok := indexes[coll]; ok {
			_, err = db.Collection(coll).
				Indexes().
				CreateMany(ctx, indexModels)
			if err != nil {
				return fmt.Errorf("failed to create indexes [%s.%s]: %w", db.Name(), coll, err)
			}
		}
	}

	// Migrate existing documents
	g, ctx := errgroup.WithContext(ctx)
	g.SetLimit(m.Concurrency)
	dbClient := db.Client()
	dbNames, err := m.listAndCheckLegacyDatabases(ctx, dbClient)
	if err != nil {
		return err
	}
	registry := newRegistry()
	for _, dbName := range dbNames {
		tenantID, found := strings.CutPrefix(dbName, legacyDbNamePrefix)
		if !found {
			continue
		}
		dbCtx := log.WithContext(ctx, rootLogger.F(log.Ctx{"database": dbName}))
		tenantID = strings.TrimPrefix(tenantID, "-")
		legacyDB := dbClient.Database(dbName,
			options.Database().
				SetReadPreference(readpref.Nearest()).
				SetRegistry(registry))
		if ctx.Err() != nil {
			break
		}
		g.Go(func() error {
			err := m.MigrateDatabase(dbCtx, db, legacyDB, tenantID)
			if err != nil {
				log.FromContext(ctx).Errorf(
					"error migrating data: %s", err.Error(),
				)
			}
			return err
		})
	}
	return g.Wait()
}

func (m migration_2_0_0) MigrateDatabase(
	ctx context.Context,
	db, legacyDB *mongo.Database,
	tenantID string,
) error {
	logger := log.FromContext(ctx)
	type migrationStatus struct {
		Started  *time.Time `bson:"started_at,omitempty"`
		Finished *time.Time `bson:"finished_at,omitempty"`

		Checkpoint map[string]any `bson:"checkpoint,omitempty"`
	}
	statusColl := db.Collection("migration_status")
	status := migrationStatus{
		Started: new(time.Now()),
	}
	err := statusColl.
		FindOneAndUpdate(ctx, bson.D{
			{Key: StorageKeyId, Value: legacyDB.Name()},
		}, bson.D{
			{Key: "$setOnInsert", Value: status},
		}, options.FindOneAndUpdate().
			SetUpsert(true).
			SetReturnDocument(options.After)).
		Decode(&status)
	if err != nil {
		if !errors.Is(err, mongo.ErrNoDocuments) {
			return fmt.Errorf("failed to check migration status: %w", err)
		}
	} else if status.Finished != nil {
		logger.Infof("migration already finished at %s", status.Finished)
		return nil
	}
	if status.Checkpoint == nil {
		status.Checkpoint = map[string]any{}
	}
	logger.Infof("migrating database documents from %q", legacyDB.Name())
	for _, coll := range []struct {
		Dst, Src string
		copy     func(
			context.Context,
			*mongo.Database,
			*mongo.Database,
			string,
			...utils.CopyOption,
		) (int64, error)
	}{
		{
			Dst:  CollectionReleases,
			Src:  CollectionReleases,
			copy: m.migrateReleases,
		},
		{
			Dst:  CollectionDeployments,
			Src:  CollectionDeployments,
			copy: m.migrateDeployments,
		},
		{
			Dst:  CollectionDevices,
			Src:  CollectionDevices,
			copy: m.migrateDevices,
		},
		{
			Dst:  CollectionDevices,
			Src:  legacyCollectionDeviceDeploymentLogs,
			copy: m.migrateDevicesLogs,
		},
		{
			Dst:  CollectionSettings,
			Src:  CollectionSettings,
			copy: m.migrateSettings,
		},
		{
			Dst:  CollectionSettings,
			Src:  legacyCollectionLimits,
			copy: m.migrateLimits,
		},
	} {
		var lastObservedID any
		doCheckpoint := m.checkpointFunc(legacyDB.Name(), coll.Src, statusColl)
		lastObservedID = status.Checkpoint[coll.Src]
		extraOpts := []utils.CopyOption{
			utils.WithBatchSize(m.BatchSize),
			utils.WithLogger(logger),
			utils.WithRecordErrorsTo(db.Collection(coll.Dst + "_errors")),
			utils.WithFindOptions(options.Find().
				SetSort(bson.D{{Key: StorageKeyId, Value: 1}}),
			),
			utils.WithBatchProcessedHook(
				m.batchProcessedHook(&lastObservedID, doCheckpoint),
			),
		}
		if lastObservedID != nil {
			if _, ok := lastObservedID.(bson.MaxKey); ok {
				continue
			}
			extraOpts = append(extraOpts, utils.WithFindFilter(bson.D{
				// Need to use $expr to compare accross types
				{Key: "$expr", Value: bson.D{
					{Key: "$gt", Value: bson.A{
						"$" + StorageKeyId, lastObservedID,
					}},
				}},
			}))
		}
		_, err := coll.copy(ctx, db, legacyDB, tenantID, extraOpts...)
		if err != nil {
			// Make sure we checkpoint before leaving
			// even if caller context is cancelled.
			ctx, cancel := context.WithTimeout(
				context.WithoutCancel(ctx),
				time.Second*10,
			)
			defer cancel()
			doCheckpoint(ctx, lastObservedID) // Try checkpoint before returning
			return fmt.Errorf("failed to migrate %s.%s: %w", legacyDB.Name(), coll.Src, err)
		}
		doCheckpoint(ctx, bson.MaxKey{})
	}
	// UploadIntents does not require document migration.
	// Only caches state for ad-hoc uploads.
	_, err = statusColl.
		UpdateOne(ctx, bson.D{
			{Key: StorageKeyId, Value: legacyDB.Name()},
		}, bson.D{
			{Key: "$set", Value: migrationStatus{
				Finished: new(time.Now()),
			}},
		})
	if err != nil {
		return fmt.Errorf("failed to record finished migration: %w", err)
	}
	return nil
}

func (m migration_2_0_0) migrateReleases(
	ctx context.Context,
	db, legacyDB *mongo.Database,
	tenantID string,
	extraOpts ...utils.CopyOption,
) (int64, error) {
	return utils.CopyCollection(ctx,
		db.Collection(CollectionReleases),
		legacyDB.Collection(CollectionReleases),
		func(release legacyReleaseExt) legacyReleaseExt {
			release.Name = release.LegacyName
			release.LegacyName = ""
			release.TenantID = tenantID
			if release.Kind == "" {
				release.Kind = model.ReleaseKindRelease
			}
			// Initialize with best possible value from data.
			if len(release.Artifacts) > 0 {
				release.Created = slices.MinFunc(release.Artifacts, func(a, b model.Image) int {
					if b.Modified == nil {
						return -1
					} else if a.Modified == nil {
						return 1
					}
					return a.Modified.Compare(*b.Modified)
				}).Modified
			} else {
				release.Created = new(time.Now())
			}
			return release
		},
		extraOpts...,
	)
}

func (m migration_2_0_0) migrateDeployments(
	ctx context.Context,
	db, legacyDB *mongo.Database,
	tenantID string,
	extraOpts ...utils.CopyOption,
) (int64, error) {
	return utils.CopyCollection(ctx,
		db.Collection(CollectionDeployments),
		legacyDB.Collection(CollectionDeployments),
		func(doc legacyDeployment) Deployment {
			doc.TenantID = tenantID
			if doc.Stats != nil {
				doc.Statistics.Status = *doc.Stats
			}
			if doc.ConstructorChecksum == "" && doc.Finished == nil {
				doc.ConstructorChecksum = uuid.NewString()
			}
			return doc.Deployment
		},
		extraOpts...,
	)
}

func (m migration_2_0_0) migrateDevices(
	ctx context.Context,
	db, legacyDB *mongo.Database,
	tenantID string,
	extraOpts ...utils.CopyOption,
) (int64, error) {
	extraOpts = append(extraOpts,
		utils.WithFindOptions(options.Find().
			SetProjection(bson.M{
				"log": 0, // Changed from bool to object with logs
			}),
		),
	)
	return utils.CopyCollection(ctx,
		db.Collection(CollectionDevices),
		legacyDB.Collection(CollectionDevices),
		func(doc DeviceDeployment) DeviceDeployment {
			doc.TenantID = tenantID
			doc.Active = doc.Active &&
				doc.Deleted == nil &&
				doc.Finished == nil
			return doc
		},
		extraOpts...,
	)
}

func (m migration_2_0_0) migrateDevicesLogs(
	ctx context.Context,
	db, legacyDB *mongo.Database,
	tenantID string,
	extraOpts ...utils.CopyOption,
) (int64, error) {
	type DeploymentLogExt struct {
		model.DeploymentLog `bson:",inline"`
		DeviceID            string `bson:"deviceid"`
		DeploymentID        string `bson:"deploymentid"`
	}
	return utils.CopyBulkWriteColleciton(ctx,
		db.Collection(CollectionDevices),
		legacyDB.Collection(legacyCollectionDeviceDeploymentLogs),
		func(doc DeploymentLogExt) mongo.WriteModel {
			return mongo.NewUpdateOneModel().
				SetFilter(bson.D{{
					Key:   StorageKeyDeviceDeploymentDeploymentID,
					Value: doc.DeploymentID,
				}, {
					Key:   StorageKeyDeviceDeploymentDeviceId,
					Value: doc.DeviceID,
				}, {
					Key:   StorageKeyTenantId,
					Value: tenantID,
				}, {
					Key:   StorageKeyDeviceDeploymentDeleted,
					Value: nil,
				}}).
				SetUpdate(bson.D{
					{Key: "$set", Value: bson.D{
						{Key: "log", Value: doc.DeploymentLog},
					}},
				})
		},
		extraOpts...,
	)
}
func (m migration_2_0_0) migrateSettings(
	ctx context.Context,
	db, legacyDB *mongo.Database,
	tenantID string,
	extraOpts ...utils.CopyOption,
) (int64, error) {
	return utils.CopyBulkWriteColleciton(ctx,
		db.Collection(CollectionSettings),
		legacyDB.Collection(CollectionSettings),
		func(doc model.StorageSettings) mongo.WriteModel {
			return mongo.NewReplaceOneModel().
				SetFilter(bson.D{
					{Key: StorageKeyId, Value: tenantID},
				}).
				SetReplacement(Settings{
					Storage:  &doc,
					TenantID: tenantID,
				}).
				SetUpsert(true)
		},
		extraOpts...,
	)
}

func (m migration_2_0_0) migrateLimits(
	ctx context.Context,
	db, legacyDB *mongo.Database,
	tenantID string,
	extraOpts ...utils.CopyOption,
) (int64, error) {

	extraOpts = append(extraOpts, utils.WithFindOptions(options.Find().
		SetProjection(bson.M{
			"name":  "$_id",
			"value": 1,
		}),
	))
	return utils.CopyBulkWriteColleciton(ctx,
		db.Collection(CollectionSettings),
		legacyDB.Collection(legacyCollectionLimits),
		func(doc model.Limit) mongo.WriteModel {
			return mongo.NewUpdateOneModel().
				SetFilter(bson.D{
					{Key: StorageKeyId, Value: tenantID},
				}).
				SetUpdate(bson.D{
					{Key: "$push", Value: bson.D{
						{Key: "limits", Value: doc},
					}},
				}).
				SetUpsert(true)
		},
		extraOpts...,
	)
}

func (m migration_2_0_0) checkpointFunc(
	dbName, collName string, statusColl *mongo.Collection,
) func(ctx context.Context, checkpoint any) {
	return func(ctx context.Context, checkpoint any) {
		_, err := statusColl.UpdateOne(ctx, bson.D{
			{Key: StorageKeyId, Value: dbName},
		}, mongo.Pipeline{{
			{Key: "$set", Value: bson.D{
				{Key: "checkpoint", Value: bson.D{
					{Key: "$setField", Value: bson.D{
						{Key: "input", Value: bson.D{
							{Key: "$ifNull", Value: bson.A{
								"$checkpoint", map[string]any{}},
							},
						}},
						{Key: "field", Value: collName},
						{Key: "value", Value: checkpoint},
					}},
				}},
			}},
		}})
		if err != nil {
			log.FromContext(ctx).Warnf("failed to save checkpoint: %s", err.Error())
		}
	}
}

const checkpointAfter = 10000

func (m migration_2_0_0) batchProcessedHook(
	lastObservedID *any,
	doCheckpoint func(ctx context.Context, checkpoint any),
) func(ctx context.Context, ids []any) error {
	var n int
	return func(ctx context.Context, ids []any) error {
		n += len(ids)
		if len(ids) > 0 {
			*lastObservedID = ids[len(ids)-1]
			if n >= checkpointAfter {
				doCheckpoint(ctx, *lastObservedID)
				n = 0
			}
		}
		return nil
	}
}

func (migration_2_0_0) MinimumVersion() migrate.Version {
	return migrate.Version{Major: 1, Minor: 2, Patch: 17}
}

func (migration_2_0_0) Version() migrate.Version {
	return migrate.Version{Major: 2, Minor: 0, Patch: 0}
}
