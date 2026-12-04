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

package utils

import (
	"context"
	"fmt"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

const defaultBatchSize = 100

type CopyOption func(opt *copyOptions)

type copyOptions struct {
	findOpts  []options.Lister[options.FindOptions]
	batchSize int
}

func WithFindOptions(findOpts ...options.Lister[options.FindOptions]) CopyOption {
	return func(opt *copyOptions) {
		opt.findOpts = append(opt.findOpts, findOpts...)
	}
}

func WithBatchSize(batchSize int) CopyOption {
	return func(opt *copyOptions) {
		opt.batchSize = batchSize
	}
}

func CopyCollection[S, T any](
	ctx context.Context,
	dst, src *mongo.Collection,
	transform func(doc T) S,
	opts ...CopyOption,
) error {
	opt := copyOptions{
		batchSize: defaultBatchSize,
	}
	for _, f := range opts {
		f(&opt)
	}
	if opt.batchSize <= 0 {
		return fmt.Errorf("invalid batch size parameter %d", opt.batchSize)
	}
	writeDocs := make([]S, 0, opt.batchSize)
	cur, err := src.Find(ctx, bson.D{}, opt.findOpts...)
	if err != nil {
		return fmt.Errorf("failed to copy documents: %w", err)
	}
	defer cur.Close(ctx)

	for cur.Next(ctx) {
		var doc T
		err := cur.Decode(&doc)
		if err != nil {
			return fmt.Errorf("failed to decode document: %w", err)
		}
		writeDocs = append(writeDocs, transform(doc))
		if len(writeDocs) < cap(writeDocs) {
			continue
		}
		_, err = dst.InsertMany(ctx, writeDocs, options.
			InsertMany().
			SetOrdered(false))
		if err != nil {
			return fmt.Errorf("failed to copy documents: %w", err)
		}
		writeDocs = writeDocs[:0]
	}
	if err := cur.Err(); err != nil {
		return fmt.Errorf("failed to read source documents: %w", err)
	}
	if len(writeDocs) > 0 {
		_, err = dst.InsertMany(ctx, writeDocs, options.
			InsertMany().
			SetOrdered(false))
		if err != nil {
			return fmt.Errorf("failed to copy documents: %w", err)
		}
	}
	return nil
}

func CopyUpsertCollection[T any](
	ctx context.Context,
	dst, src *mongo.Collection,
	dstQuery func(doc T) any,
	dstUpdate func(doc T) any,
	opts ...CopyOption,
) error {
	opt := copyOptions{
		batchSize: defaultBatchSize,
	}
	for _, f := range opts {
		f(&opt)
	}
	if opt.batchSize <= 0 {
		return fmt.Errorf("invalid batch size parameter %d", opt.batchSize)
	}
	writeModels := make([]mongo.WriteModel, 0, opt.batchSize)
	cur, err := src.Find(ctx, bson.D{}, opt.findOpts...)
	if err != nil {
		return fmt.Errorf("failed to copy documents: %w", err)
	}
	defer cur.Close(ctx)
	for cur.Next(ctx) {
		var doc T
		err := cur.Decode(&doc)
		if err != nil {
			return fmt.Errorf("failed to decode document: %w", err)
		}
		writeModels = append(writeModels, mongo.NewUpdateOneModel().
			SetFilter(dstQuery(doc)).
			SetUpdate(dstUpdate(doc)).
			SetUpsert(true))
		if len(writeModels) < cap(writeModels) {
			continue
		}
		// NOTE: Since upserts are sensitive to order, these bulk writes needs
		// to be ordered to be correct.
		_, err = dst.BulkWrite(ctx, writeModels, options.BulkWrite().
			SetOrdered(true))
		if err != nil {
			return fmt.Errorf("failed to copy documents: %w", err)
		}
		writeModels = writeModels[:0]
	}
	if err := cur.Err(); err != nil {
		return fmt.Errorf("failed to read source documents: %w", err)
	}
	if len(writeModels) > 0 {
		_, err = dst.BulkWrite(ctx, writeModels, options.BulkWrite().
			SetOrdered(true))
		if err != nil {
			return fmt.Errorf("failed to copy documents: %w", err)
		}
	}
	return nil
}
