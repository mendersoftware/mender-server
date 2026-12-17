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
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/pkg/errors"
	"golang.org/x/sync/errgroup"
	"golang.org/x/sync/semaphore"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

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

func (migration_2_0_0) srcCollections() []string {
	return []string{
		CollectionDeployments,
		CollectionDevices,
		CollectionReleases,
		CollectionSettings,
		legacyCollectionDeviceDeploymentLogs,
		legacyCollectionLimits,
	}
}

func (migration_2_0_0) collDependencyDepth(coll string) int {
	switch coll {
	case legacyCollectionDeviceDeploymentLogs:
		// CollectionDevices
		return 1
	case legacyCollectionLimits:
		// CollectionSettings
		return 1
	}
	return 0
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
			// Around 1.2.15 we stopped updating migration info in the default db.
			// Let's skip the database if there's no data to migrate.
			var nonEmpty bool
			for _, coll := range m.srcCollections() {
				n, err := legacyDB.Collection(coll).
					EstimatedDocumentCount(ctx)
				if err != nil {
					return nil, fmt.Errorf(
						"error checking if database is empty: %w",
						err,
					)
				}
				if n > 0 {
					nonEmpty = true
					break
				}
			}
			if nonEmpty {
				return nil, fmt.Errorf(
					"[%s] database version %s is lower than minimum required "+
						"version %s. Please upgrade to mender-server v4.1 first",
					db.Name, last.Version, m.MinimumVersion(),
				)
			} else {
				log.FromContext(ctx).Warnf(
					"skipping empty database %s (version: %s)",
					db.Name, last.Version,
				)
			}
		} else {
			dbNames = append(dbNames, db.Name)
		}
	}
	return dbNames, nil
}

func (migration_2_0_0) indexes(collName string, preMigration bool) []mongo.IndexModel {
	switch {
	case collName == CollectionDeployments && !preMigration:
		return []mongo.IndexModel{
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
		}
	case collName == CollectionDeployments && preMigration:
		return []mongo.IndexModel{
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
		}
	case collName == CollectionDevices && preMigration:
		return []mongo.IndexModel{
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
		}
	case collName == CollectionDevices && !preMigration:
		return []mongo.IndexModel{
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
				Options: options.Index().
					SetPartialFilterExpression(bson.D{
						{Key: StorageKeyDeviceDeploymentDeleted, Value: nil},
					}),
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
		}
	case collName == CollectionReleases && preMigration:
		return []mongo.IndexModel{
			// 2 correctness indexes (unique name and artifact ID)
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyReleaseArtifactsId, Value: 1},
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
		}
	case collName == CollectionReleases && !preMigration:
		return []mongo.IndexModel{
			// Following indexes are for listing (filtering and sorting)
			{
				Keys: bson.D{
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
					{Key: StorageKeyReleaseModified, Value: -1},
				},
			},
			{
				Keys: bson.D{
					{Key: StorageKeyTenantId, Value: 1},
					{Key: StorageKeyReleaseTags, Value: 1},
					{Key: StorageKeyReleaseModified, Value: -1},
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
		}
	case collName == CollectionUploadIntents && !preMigration:
		return []mongo.IndexModel{
			{Keys: bson.D{
				{Key: "status", Value: 1},
				{Key: "expire", Value: 1},
			}},
		}
	}
	return nil
}

func (migration_2_0_0) dstColls() []string {
	return []string{
		CollectionDeployments,
		CollectionDevices,
		CollectionReleases,
		CollectionSettings,
		CollectionUploadIntents,
	}
}

//nolint:gocyclo
func (m migration_2_0_0) Up(ctx context.Context, db *mongo.Database, from migrate.Version) error {
	rootLogger := log.FromContext(ctx)
	// Create collection and secondary indexes that impose constraints on the collection
	for _, coll := range m.dstColls() {
		err := db.CreateCollection(ctx, coll)
		if err != nil {
			return fmt.Errorf("failed to create collection: %w", err)
		}
		if indexModels := m.indexes(coll, true); len(indexModels) > 0 {
			_, err = db.Collection(coll).
				Indexes().
				CreateMany(ctx, indexModels)
			if err != nil {
				return fmt.Errorf("failed to create indexes [%s.%s]: %w", db.Name(), coll, err)
			}
		}
	}

	// Migrate existing documents
	g, sCtx := errgroup.WithContext(ctx)
	g.SetLimit(m.Concurrency)                          // Database coordinator concurrency
	sem := semaphore.NewWeighted(int64(m.Concurrency)) // Collection worker concurrency
	dbClient := db.Client()
	dbNames, err := m.listAndCheckLegacyDatabases(sCtx, dbClient)
	if err != nil {
		return err
	}
	registry := newRegistry()
	for _, dbName := range dbNames {
		tenantID, found := strings.CutPrefix(dbName, legacyDbNamePrefix)
		if !found {
			continue
		}
		dbCtx := log.WithContext(sCtx, rootLogger.F(log.Ctx{"database": dbName}))
		tenantID = strings.TrimPrefix(tenantID, "-")
		legacyDB := dbClient.Database(dbName,
			options.Database().
				SetRegistry(registry))
		if sCtx.Err() != nil {
			break
		}
		g.Go(func() error {
			err := m.MigrateDatabase(dbCtx, db, legacyDB, tenantID, sem)
			if err != nil {
				return fmt.Errorf("error migrating database '%s': %w", dbName, err)
			}
			return nil
		})
	}
	err = g.Wait()
	if err != nil {
		return err
	}
	// Create remainder of secnodary indexes
	for _, coll := range m.dstColls() {
		if indexModels := m.indexes(coll, false); len(indexModels) > 0 {
			_, err = db.Collection(coll).
				Indexes().
				CreateMany(ctx, indexModels)
			if err != nil {
				return fmt.Errorf("failed to create indexes [%s.%s]: %w", db.Name(), coll, err)
			}
		}
	}
	return nil
}

func (m migration_2_0_0) MigrateDatabase(
	ctx context.Context,
	db, legacyDB *mongo.Database,
	tenantID string,
	sem *semaphore.Weighted,
) error {
	logger := log.FromContext(ctx)
	statusColl := db.Collection("migration_status")

	type checkpoint struct {
		ID         string `bson:"id"`
		Collection string `bson:"coll"`
		Stage      int    `bson:"stage"`
		Min        any    `bson:"min"`
		Max        any    `bson:"max"`
	}
	type migrationStatus struct {
		Started *time.Time `bson:"started_at,omitempty"`
		Updated *time.Time `bson:"updated_at,omitempty"`

		Checkpoint []checkpoint `bson:"checkpoint,omitempty"`
	}
	var status migrationStatus
	err := statusColl.
		FindOneAndUpdate(ctx, bson.D{
			{Key: StorageKeyId, Value: legacyDB.Name()},
		}, bson.D{
			{Key: "$setOnInsert", Value: migrationStatus{
				Started: new(time.Now()),
			}},
		}, options.FindOneAndUpdate().
			SetUpsert(true).
			SetReturnDocument(options.After)).
		Decode(&status)
	if err != nil {
		if !errors.Is(err, mongo.ErrNoDocuments) {
			return fmt.Errorf("failed to check migration status: %w", err)
		}
	}
	logger.Infof("migrating database documents from %q", legacyDB.Name())
	if len(status.Checkpoint) == 0 {
		if status.Updated != nil {
			logger.Infof("migration already finished at %s", status.Updated)
			return nil
		} else {
			// Create checkpoints
			var (
				minKey bson.MinKey
				maxKey bson.MaxKey

				docCounts = make(map[string]int64)
			)
			for _, coll := range m.srcCollections() {
				cs, checkpoints, err := splitByID(ctx, legacyDB.Collection(coll))
				if err != nil {
					return fmt.Errorf("failed to split collection into chunks: %w", err)
				}
				docCounts[coll] = cs
				var start any = minKey
				for i, fin := range append(checkpoints, maxKey) {
					finish := fin
					status.Checkpoint = append(status.Checkpoint, checkpoint{
						ID:         fmt.Sprintf("%s.%d", coll, i),
						Collection: coll,
						Stage:      m.collDependencyDepth(coll),
						Min:        start,
						Max:        finish,
					})
					start = finish
				}
			}
			_, err = statusColl.UpdateByID(ctx, legacyDB.Name(), bson.D{
				{Key: "$set", Value: bson.D{
					{Key: "checkpoint", Value: status.Checkpoint},
				}},
			})
			if err != nil {
				return fmt.Errorf("failed to save checkpoints: %w", err)
			}
			logger.Debugf("split databases into %d checkpoint chunks",
				len(status.Checkpoint))
			logger.Debugf("estimated collection sizes: %v", docCounts)
		}
	}
	slices.SortFunc(status.Checkpoint, func(a, b checkpoint) int {
		return cmp.Compare(a.Stage, b.Stage)
	})
	var stage int
	sg, sCtx := errgroup.WithContext(ctx)
	for _, checkpoint := range status.Checkpoint {
		if checkpoint.Stage != stage {
			if err := sg.Wait(); err != nil {
				return err
			}
			sg, sCtx = errgroup.WithContext(ctx)
			stage = checkpoint.Stage
		}
		lastObservedID := checkpoint.Min
		doCheckpoint := m.checkpointFunc(legacyDB.Name(), checkpoint.ID, statusColl)
		extraOpts := []utils.CopyOption{
			utils.WithBatchSize(m.BatchSize),
			utils.WithLogger(logger),
			utils.WithRecordErrorsTo(db.Collection(checkpoint.Collection + "_errors")),
			utils.WithFindOptions(options.Find().
				SetSort(bson.D{{Key: StorageKeyId, Value: 1}}),
			),
			utils.WithFindFilter(m.filterFromCheckpoint(checkpoint.Min, checkpoint.Max)),
			utils.WithBatchProcessedHook(
				m.batchProcessedHook(&lastObservedID, doCheckpoint),
			),
		}
		if err := sem.Acquire(sCtx, 1); err != nil {
			if werr := sg.Wait(); werr != nil {
				return werr
			}
			return err
		}
		sg.Go(func() error {
			defer sem.Release(1)
			logger.Debugf("migrating collection %s (checkpoint: %s)",
				checkpoint.Collection, checkpoint.ID)
			_, err := m.migrationFunc(checkpoint.Collection)(
				sCtx, db, legacyDB, tenantID, extraOpts...,
			)
			if err != nil {
				ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second*5)
				defer cancel()
				_ = doCheckpoint(ctx, lastObservedID)
				return err
			}
			err = doCheckpoint(sCtx, bson.MaxKey{})
			return err
		})
	}
	return sg.Wait()
}

func (m migration_2_0_0) migrationFunc(srcColl string) func(
	ctx context.Context, dst, src *mongo.Database, tenantID string, extraOpts ...utils.CopyOption,
) (int64, error) {
	switch srcColl {
	case CollectionReleases:
		return m.migrateReleases
	case CollectionDeployments:
		return m.migrateDeployments
	case CollectionDevices:
		return m.migrateDevices
	case legacyCollectionDeviceDeploymentLogs:
		return m.migrateDevicesLogs
	case CollectionSettings:
		return m.migrateSettings
	case legacyCollectionLimits:
		return m.migrateLimits
	default:
		panic(fmt.Sprintf("no migration function for %s", srcColl))
	}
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
			}
			if release.Created == nil {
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
	return utils.CopyBulkWriteCollection(ctx,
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
	return utils.CopyBulkWriteCollection(ctx,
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
	cur, err := legacyDB.Collection(legacyCollectionLimits).
		Aggregate(ctx, mongo.Pipeline{
			{{Key: "$group", Value: bson.D{
				{Key: "_id", Value: "$_id"},
				{Key: "limit", Value: bson.D{
					{Key: "$first", Value: bson.D{
						{Key: "name", Value: "$_id"},
						{Key: "value", Value: "$value"},
					}},
				}},
			}}},
		})
	if err != nil {
		return 0, fmt.Errorf("failed to aggregate limits: %w", err)
	}
	res := []model.Limit{}
	for cur.Next(ctx) {
		var doc struct {
			Limit model.Limit `bson:"limit"`
		}
		err := cur.Decode(&doc)
		if err != nil {
			return 0, fmt.Errorf("failed to decode limit result: %w", err)
		}
		res = append(res, doc.Limit)
	}
	_, err = db.Collection(CollectionSettings).
		UpdateOne(ctx, bson.D{
			{Key: StorageKeyId, Value: tenantID},
		}, bson.D{
			{Key: "$set", Value: bson.D{
				{Key: "limits", Value: res},
			}},
		}, options.UpdateOne().
			SetUpsert(true))
	return 0, err
}

func (migration_2_0_0) filterFromCheckpoint(start, finish any) bson.D {
	expr := make([]bson.D, 0, 2)
	if _, ok := start.(bson.MinKey); !ok {
		expr = append(expr, bson.D{
			{Key: "$expr", Value: bson.D{
				{Key: "$gt", Value: bson.A{"$_id", start}},
			}},
		})
	}
	if _, ok := finish.(bson.MaxKey); !ok {
		expr = append(expr, bson.D{
			{Key: "$expr", Value: bson.D{
				{Key: "$lte", Value: bson.A{"$_id", finish}},
			}},
		})
	}
	if len(expr) > 0 {
		return bson.D{
			{Key: "$and", Value: expr},
		}
	}
	return bson.D{}
}

func splitByID(ctx context.Context, coll *mongo.Collection) (int64, []any, error) {
	collSize, err := coll.EstimatedDocumentCount(ctx)
	if err != nil {
		return 0, nil, fmt.Errorf("failed to get collection size: %w", err)
	}
	if collSize < 5e5 {
		return collSize, nil, nil
	}
	cur, err := coll.Aggregate(ctx, mongo.Pipeline{
		{{Key: "$sample", Value: bson.D{
			{Key: "size", Value: max(collSize/5e4, 10)},
		}}},
		{{Key: "$project", Value: bson.D{{Key: StorageKeyId, Value: 1}}}},
		{{Key: "$bucketAuto", Value: bson.D{
			{Key: "groupBy", Value: "$" + StorageKeyId},
			{Key: "buckets", Value: max(collSize/5e5, 1) + 1},
		}}},
	})
	if err != nil {
		return collSize, nil, err
	}
	var buckets []struct {
		ID struct {
			Min any `bson:"min"`
		} `bson:"_id"`
	}
	err = cur.All(ctx, &buckets)
	if err != nil {
		return collSize, nil, err
	}
	if len(buckets) == 0 {
		return collSize, nil, mongo.ErrNoDocuments
	}
	result := make([]any, 0, len(buckets)-1)
	for i := 1; i < len(buckets); i++ {
		result = append(result, buckets[i].ID.Min)
	}
	return collSize, result, nil
}

func (m migration_2_0_0) checkpointFunc(
	dbName string, id string, statusColl *mongo.Collection,
) func(ctx context.Context, checkpoint any) error {
	return func(ctx context.Context, checkpoint any) error {
		var update bson.D
		if _, ok := checkpoint.(bson.MaxKey); ok {
			update = bson.D{
				{Key: "$pull", Value: bson.D{
					{Key: "checkpoint", Value: bson.D{
						{Key: "id", Value: id},
					}},
				}},
				{Key: "$set", Value: bson.D{
					{Key: "updated_at", Value: time.Now()},
				}},
			}
		} else {
			update = bson.D{
				{Key: "$set", Value: bson.D{
					{Key: "checkpoint.$.min", Value: checkpoint},
					{Key: "updated_at", Value: time.Now()},
				}},
			}
		}
		_, err := statusColl.UpdateOne(ctx, bson.D{
			{Key: StorageKeyId, Value: dbName},
			{Key: "checkpoint.id", Value: id},
		}, update)
		return err
	}
}

const checkpointAfter = 10000

func (m migration_2_0_0) batchProcessedHook(
	lastObservedID *any,
	doCheckpoint func(ctx context.Context, checkpoint any) error,
) func(ctx context.Context, ids []any) error {
	var n int
	return func(ctx context.Context, ids []any) error {
		n += len(ids)
		if len(ids) > 0 {
			*lastObservedID = ids[len(ids)-1]
			if n >= checkpointAfter {
				n = 0
				return doCheckpoint(ctx, *lastObservedID)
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
