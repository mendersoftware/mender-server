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

package utils_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"

	. "github.com/mendersoftware/mender-server/pkg/mongo/v2/migrate/utils"
)

const testDbName = "migrate_utils_test"

type srcDoc struct {
	ID    string `bson:"_id"`
	Name  string `bson:"name"`
	Value int    `bson:"value"`
}

type dstDoc struct {
	ID      string `bson:"_id"`
	Name    string `bson:"name"`
	Doubled int    `bson:"doubled"`
}

func transformDoc(doc srcDoc) dstDoc {
	return dstDoc{
		ID:      doc.ID,
		Name:    doc.Name,
		Doubled: doc.Value * 2,
	}
}

func setupCollections(
	t *testing.T,
	srcDocs, dstDocs []any,
) (dst, src *mongo.Collection) {
	t.Helper()
	db.Wipe()
	database := db.Client().Database(testDbName)
	src = database.Collection("src")
	dst = database.Collection("dst")
	if len(srcDocs) > 0 {
		_, err := src.InsertMany(db.CTX(), srcDocs)
		require.NoError(t, err)
	}
	if len(dstDocs) > 0 {
		_, err := dst.InsertMany(db.CTX(), dstDocs)
		require.NoError(t, err)
	}
	return dst, src
}

func findAll[T any](t *testing.T, collection *mongo.Collection) []T {
	t.Helper()
	cur, err := collection.Find(db.CTX(), bson.D{},
		options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}))
	require.NoError(t, err)
	res := []T{}
	require.NoError(t, cur.All(db.CTX(), &res))
	return res
}

// genSrcDocs generates n source documents with zero-padded IDs so that
// sorting on _id matches generation order.
func genSrcDocs(n int) []any {
	docs := make([]any, n)
	for i := range docs {
		docs[i] = srcDoc{
			ID:    fmt.Sprintf("%03d", i),
			Name:  fmt.Sprintf("doc-%03d", i),
			Value: i,
		}
	}
	return docs
}

// genDstDocs generates the expected destination documents for the
// source documents in the range [from, to) returned by genSrcDocs.
func genDstDocs(from, to int) []dstDoc {
	docs := make([]dstDoc, 0, to-from)
	for i := from; i < to; i++ {
		docs = append(docs, dstDoc{
			ID:      fmt.Sprintf("%03d", i),
			Name:    fmt.Sprintf("doc-%03d", i),
			Doubled: i * 2,
		})
	}
	return docs
}

// serverRejectedUpdate returns an update that passes client-side validation
// but is rejected by the server (conflicting operators on the same path),
// so that the failure happens on a single operation inside a bulk write.
func serverRejectedUpdate(doc srcDoc) any {
	return bson.D{
		{Key: "$set", Value: bson.D{{Key: "doubled", Value: doc.Value * 2}}},
		{Key: "$inc", Value: bson.D{{Key: "doubled", Value: 1}}},
	}
}

func sortByID() CopyOption {
	return WithFindOptions(options.Find().
		SetSort(bson.D{{Key: "_id", Value: 1}}))
}

func canceledContext() context.Context {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	return ctx
}

func TestCopyCollection(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping TestCopyCollection in short mode.")
	}

	testCases := []struct {
		Name string

		CTX     context.Context
		SrcDocs []any
		DstDocs []any
		Opts    []CopyOption

		Expected []dstDoc
		Error    string
	}{{
		Name: "ok",

		SrcDocs: []any{
			srcDoc{ID: "1", Name: "one", Value: 1},
			srcDoc{ID: "2", Name: "two", Value: 2},
			srcDoc{ID: "3", Name: "three", Value: 3},
		},

		Expected: []dstDoc{
			{ID: "1", Name: "one", Doubled: 2},
			{ID: "2", Name: "two", Doubled: 4},
			{ID: "3", Name: "three", Doubled: 6},
		},
	}, {
		Name: "ok/empty source",

		Expected: []dstDoc{},
	}, {
		Name: "ok/appends to existing destination",

		SrcDocs: []any{
			srcDoc{ID: "2", Name: "two", Value: 2},
		},
		DstDocs: []any{
			dstDoc{ID: "1", Name: "one", Doubled: 2},
		},

		Expected: []dstDoc{
			{ID: "1", Name: "one", Doubled: 2},
			{ID: "2", Name: "two", Doubled: 4},
		},
	}, {
		Name: "error/find",

		CTX: canceledContext(),
		SrcDocs: []any{
			srcDoc{ID: "1", Name: "one", Value: 1},
		},

		Expected: []dstDoc{},
		Error:    "failed to copy documents",
	}, {
		Name: "error/decode",

		SrcDocs: []any{
			bson.D{
				{Key: "_id", Value: "1"},
				{Key: "name", Value: "one"},
				{Key: "value", Value: "not a number"},
			},
		},

		Expected: []dstDoc{},
		Error:    "failed to decode document",
	}, {
		Name: "error/insert duplicate key",

		SrcDocs: []any{
			srcDoc{ID: "1", Name: "one", Value: 1},
		},
		DstDocs: []any{
			dstDoc{ID: "1", Name: "existing", Doubled: 0},
		},

		Expected: []dstDoc{
			{ID: "1", Name: "existing", Doubled: 0},
		},
		Error: "failed to copy document",
	}, {
		Name: "ok/multiple batches with partial last batch",

		SrcDocs: genSrcDocs(25),
		Opts:    []CopyOption{WithBatchSize(10)},

		Expected: genDstDocs(0, 25),
	}, {
		Name: "ok/exact multiple of batch size",

		SrcDocs: genSrcDocs(20),
		Opts:    []CopyOption{WithBatchSize(10)},

		Expected: genDstDocs(0, 20),
	}, {
		Name: "ok/batch size of one",

		SrcDocs: genSrcDocs(5),
		Opts:    []CopyOption{WithBatchSize(1)},

		Expected: genDstDocs(0, 5),
	}, {
		Name: "ok/batch size larger than source",

		SrcDocs: genSrcDocs(5),
		Opts:    []CopyOption{WithBatchSize(10)},

		Expected: genDstDocs(0, 5),
	}, {
		Name: "ok/empty source with batch size",

		Opts: []CopyOption{WithBatchSize(10)},

		Expected: []dstDoc{},
	}, {
		Name: "ok/more documents than default batch size",

		SrcDocs: genSrcDocs(250),

		Expected: genDstDocs(0, 250),
	}, {
		Name: "error/invalid batch size",

		SrcDocs: genSrcDocs(5),
		Opts:    []CopyOption{WithBatchSize(0)},

		Expected: []dstDoc{},
		Error:    "invalid batch size",
	}, {
		Name: "error/negative batch size",

		SrcDocs: genSrcDocs(5),
		Opts:    []CopyOption{WithBatchSize(-1)},

		Expected: []dstDoc{},
		Error:    "invalid batch size",
	}, {
		Name: "error/duplicate key in later batch",

		// Unordered inserts: the conflicting document is skipped, but
		// the rest of the batch is still written before the error is
		// returned. Batches after the failing one are not written.
		SrcDocs: genSrcDocs(25),
		DstDocs: []any{
			dstDoc{ID: "012", Name: "existing", Doubled: -1},
		},
		Opts: []CopyOption{sortByID(), WithBatchSize(10)},

		Expected: append(append(genDstDocs(0, 12),
			dstDoc{ID: "012", Name: "existing", Doubled: -1}),
			genDstDocs(13, 20)...),
		Error: "failed to copy documents",
	}, {
		Name: "error/duplicate key in last partial batch",

		SrcDocs: genSrcDocs(25),
		DstDocs: []any{
			dstDoc{ID: "022", Name: "existing", Doubled: -1},
		},
		Opts: []CopyOption{sortByID(), WithBatchSize(10)},

		Expected: append(append(genDstDocs(0, 22),
			dstDoc{ID: "022", Name: "existing", Doubled: -1}),
			genDstDocs(23, 25)...),
		Error: "failed to copy documents",
	}}

	for _, tc := range testCases {
		t.Run(tc.Name, func(t *testing.T) {
			dst, src := setupCollections(t, tc.SrcDocs, tc.DstDocs)
			ctx := tc.CTX
			if ctx == nil {
				ctx = db.CTX()
			}

			err := CopyCollection(ctx, dst, src, transformDoc, tc.Opts...)
			if tc.Error != "" {
				assert.ErrorContains(t, err, tc.Error)
			} else {
				assert.NoError(t, err)
			}
			assert.Equal(t, tc.Expected, findAll[dstDoc](t, dst))
		})
	}
}

func TestCopyUpsertCollection(t *testing.T) {
	if testing.Short() {
		t.Skip("skipping TestCopyUpsertCollection in short mode.")
	}

	dstQuery := func(doc srcDoc) any {
		return bson.D{{Key: "_id", Value: doc.ID}}
	}
	dstUpdate := func(doc srcDoc) any {
		return bson.D{{Key: "$set", Value: bson.D{
			{Key: "name", Value: doc.Name},
			{Key: "doubled", Value: doc.Value * 2},
		}}}
	}

	testCases := []struct {
		Name string

		CTX       context.Context
		SrcDocs   []any
		DstDocs   []any
		DstQuery  func(doc srcDoc) any
		DstUpdate func(doc srcDoc) any
		Opts      []CopyOption

		Expected []dstDoc
		Error    string
	}{{
		Name: "ok/insert into empty destination",

		SrcDocs: []any{
			srcDoc{ID: "1", Name: "one", Value: 1},
			srcDoc{ID: "2", Name: "two", Value: 2},
		},

		Expected: []dstDoc{
			{ID: "1", Name: "one", Doubled: 2},
			{ID: "2", Name: "two", Doubled: 4},
		},
	}, {
		Name: "ok/update existing and insert missing",

		SrcDocs: []any{
			srcDoc{ID: "1", Name: "one", Value: 1},
			srcDoc{ID: "2", Name: "two", Value: 2},
		},
		DstDocs: []any{
			dstDoc{ID: "1", Name: "stale", Doubled: 0},
			dstDoc{ID: "3", Name: "untouched", Doubled: 6},
		},

		Expected: []dstDoc{
			{ID: "1", Name: "one", Doubled: 2},
			{ID: "2", Name: "two", Doubled: 4},
			{ID: "3", Name: "untouched", Doubled: 6},
		},
	}, {
		Name: "ok/multiple source documents merge into one",

		SrcDocs: []any{
			srcDoc{ID: "1", Name: "one", Value: 1},
			srcDoc{ID: "2", Name: "two", Value: 2},
		},
		DstQuery: func(srcDoc) any {
			return bson.D{{Key: "_id", Value: "merged"}}
		},
		DstUpdate: func(doc srcDoc) any {
			return bson.D{{Key: "$inc", Value: bson.D{
				{Key: "doubled", Value: doc.Value * 2},
			}}}
		},

		Expected: []dstDoc{
			{ID: "merged", Doubled: 6},
		},
	}, {
		Name: "ok/empty source",

		DstDocs: []any{
			dstDoc{ID: "1", Name: "one", Doubled: 2},
		},

		Expected: []dstDoc{
			{ID: "1", Name: "one", Doubled: 2},
		},
	}, {
		Name: "error/find",

		CTX: canceledContext(),
		SrcDocs: []any{
			srcDoc{ID: "1", Name: "one", Value: 1},
		},

		Expected: []dstDoc{},
		Error:    "failed to copy documents",
	}, {
		Name: "error/decode",

		SrcDocs: []any{
			bson.D{
				{Key: "_id", Value: "1"},
				{Key: "name", Value: "one"},
				{Key: "value", Value: "not a number"},
			},
		},

		Expected: []dstDoc{},
		Error:    "failed to decode document",
	}, {
		Name: "error/invalid update document",

		SrcDocs: []any{
			srcDoc{ID: "1", Name: "one", Value: 1},
		},
		DstUpdate: func(doc srcDoc) any {
			// Update documents must only contain update operators
			return bson.D{{Key: "name", Value: doc.Name}}
		},

		Expected: []dstDoc{},
		Error:    "failed to copy document",
	}, {
		Name: "ok/multiple batches with partial last batch",

		SrcDocs: genSrcDocs(25),
		Opts:    []CopyOption{WithBatchSize(10)},

		Expected: genDstDocs(0, 25),
	}, {
		Name: "ok/exact multiple of batch size",

		SrcDocs: genSrcDocs(20),
		Opts:    []CopyOption{WithBatchSize(10)},

		Expected: genDstDocs(0, 20),
	}, {
		Name: "ok/batch size of one",

		SrcDocs: genSrcDocs(5),
		Opts:    []CopyOption{WithBatchSize(1)},

		Expected: genDstDocs(0, 5),
	}, {
		Name: "ok/empty source with batch size",

		Opts: []CopyOption{WithBatchSize(10)},

		Expected: []dstDoc{},
	}, {
		Name: "ok/more documents than default batch size",

		SrcDocs: genSrcDocs(250),

		Expected: genDstDocs(0, 250),
	}, {
		Name: "ok/last write wins across batches",

		SrcDocs: genSrcDocs(25),
		DstQuery: func(srcDoc) any {
			return bson.D{{Key: "_id", Value: "merged"}}
		},
		Opts: []CopyOption{sortByID(), WithBatchSize(10)},

		Expected: []dstDoc{
			{ID: "merged", Name: "doc-024", Doubled: 48},
		},
	}, {
		Name: "ok/non-idempotent update applied once per document",

		// $inc detects batches being re-sent: every source document
		// must be applied exactly once.
		SrcDocs: genSrcDocs(25),
		DstQuery: func(srcDoc) any {
			return bson.D{{Key: "_id", Value: "merged"}}
		},
		DstUpdate: func(doc srcDoc) any {
			return bson.D{{Key: "$inc", Value: bson.D{
				{Key: "doubled", Value: doc.Value * 2},
			}}}
		},
		Opts: []CopyOption{WithBatchSize(10)},

		// 2 * (0 + 1 + ... + 24) = 600
		Expected: []dstDoc{
			{ID: "merged", Doubled: 600},
		},
	}, {
		Name: "error/invalid batch size",

		SrcDocs: genSrcDocs(5),
		Opts:    []CopyOption{WithBatchSize(0)},

		Expected: []dstDoc{},
		Error:    "invalid batch size",
	}, {
		Name: "error/negative batch size",

		SrcDocs: genSrcDocs(5),
		Opts:    []CopyOption{WithBatchSize(-1)},

		Expected: []dstDoc{},
		Error:    "invalid batch size",
	}, {
		Name: "error/ordered write stops at failing document",

		// Ordered bulk writes: documents before the failing one are
		// written, the failing document and everything after it is not.
		SrcDocs: genSrcDocs(25),
		DstUpdate: func(doc srcDoc) any {
			if doc.ID == "012" {
				return serverRejectedUpdate(doc)
			}
			return dstUpdate(doc)
		},
		Opts: []CopyOption{sortByID(), WithBatchSize(10)},

		Expected: genDstDocs(0, 12),
		Error:    "failed to copy documents",
	}, {
		Name: "error/client-side validation rejects whole batch",

		// The driver validates update documents before sending, so an
		// invalid update discards the entire batch it belongs to.
		SrcDocs: genSrcDocs(25),
		DstUpdate: func(doc srcDoc) any {
			if doc.ID == "012" {
				return bson.D{{Key: "name", Value: doc.Name}}
			}
			return dstUpdate(doc)
		},
		Opts: []CopyOption{sortByID(), WithBatchSize(10)},

		Expected: genDstDocs(0, 10),
		Error:    "failed to copy documents",
	}, {
		Name: "error/failure in last partial batch",

		SrcDocs: genSrcDocs(25),
		DstUpdate: func(doc srcDoc) any {
			if doc.ID == "022" {
				return serverRejectedUpdate(doc)
			}
			return dstUpdate(doc)
		},
		Opts: []CopyOption{sortByID(), WithBatchSize(10)},

		Expected: genDstDocs(0, 22),
		Error:    "failed to copy documents",
	}}

	for _, tc := range testCases {
		t.Run(tc.Name, func(t *testing.T) {
			dst, src := setupCollections(t, tc.SrcDocs, tc.DstDocs)
			ctx := tc.CTX
			if ctx == nil {
				ctx = db.CTX()
			}
			query := dstQuery
			update := dstUpdate
			if tc.DstQuery != nil {
				query = tc.DstQuery
			}
			if tc.DstUpdate != nil {
				update = tc.DstUpdate
			}

			err := CopyUpsertCollection(ctx, dst, src, query, update, tc.Opts...)
			if tc.Error != "" {
				assert.ErrorContains(t, err, tc.Error)
			} else {
				assert.NoError(t, err)
			}
			assert.Equal(t, tc.Expected, findAll[dstDoc](t, dst))
		})
	}
}
