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
	"errors"
	"fmt"
	"time"

	"github.com/mendersoftware/mender-server/pkg/log"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

const defaultBatchSize = 100

type CopyOption func(opt *copyOptions)

type copyOptions struct {
	findOpts   []options.Lister[options.FindOptions]
	findFilter any
	batchSize  int

	logger         *log.Logger
	recordErrorsTo *mongo.Collection

	batchProcessedHook func(context.Context, []any) error
}

func WithFindOptions(findOpts ...options.Lister[options.FindOptions]) CopyOption {
	return func(opt *copyOptions) {
		opt.findOpts = append(opt.findOpts, findOpts...)
	}
}

func WithFindFilter(filter any) CopyOption {
	return func(opt *copyOptions) {
		opt.findFilter = filter
	}
}

func WithBatchSize(batchSize int) CopyOption {
	return func(opt *copyOptions) {
		opt.batchSize = batchSize
	}
}

func WithRecordErrorsTo(coll *mongo.Collection) CopyOption {
	return func(opt *copyOptions) {
		opt.recordErrorsTo = coll
	}
}

func WithLogger(logger *log.Logger) CopyOption {
	return func(opt *copyOptions) {
		opt.logger = logger
	}
}

func WithBatchProcessedHook(hook func(context.Context, []any) error) CopyOption {
	return func(opt *copyOptions) {
		opt.batchProcessedHook = hook
	}
}

type writeErrorID struct {
	Namespace  string `bson:"ns"`
	DocumentID any    `bson:"_id"`
}

type writeError struct {
	ID        writeErrorID `bson:"_id"`
	Document  any          `bson:"doc"`
	Error     string       `bson:"error"`
	ErrorCode int          `bson:"errCode,omitempty"`
	Raw       bson.Raw     `bson:"raw,omitempty"`
	Kind      string       `bson:"kind"`
	Timestamp time.Time    `bson:"ts"`
}

func errType(err error) string {
	for {
		unwrapped := errors.Unwrap(err)
		if unwrapped == nil || unwrapped == err {
			break
		}
		err = unwrapped
	}
	return fmt.Sprintf("%T", err)
}

func handleDecodeError(
	ctx context.Context,
	opt copyOptions,
	decodeErr error,
	doc bson.Raw,
	docID bson.RawValue,
	ns string,
) (skip bool, err error) {
	if decodeErr == nil {
		return false, nil
	}
	err = fmt.Errorf("failed to decode document: %w", decodeErr)
	if opt.recordErrorsTo == nil {
		return false, err
	}
	_, isDecode := errors.AsType[*bson.DecodeError](decodeErr)
	if !isDecode {
		_, isDecode = errors.AsType[bson.ValueDecoderError](decodeErr)
	}
	if !isDecode {
		return false, err
	}
	_, err = opt.recordErrorsTo.InsertOne(ctx, writeError{
		ID: writeErrorID{
			DocumentID: docID,
			Namespace:  ns,
		},
		Document:  doc,
		Error:     decodeErr.Error(),
		Kind:      errType(err),
		Timestamp: time.Now(),
	})
	if err != nil && !mongo.IsDuplicateKeyError(err) {
		err = fmt.Errorf("error recording decode error: %w", err)
		return false, err
	} else if opt.logger != nil {
		opt.logger.Warnf("recorded decode error: %s", decodeErr.Error())
	}
	return true, nil
}

func handleBulkWriteException[S any](
	ctx context.Context,
	opt copyOptions,
	err error,
	writeDocs []S,
	srcDocIDs []any,
	ns string,
) error {
	if err == nil {
		return nil
	}
	if opt.recordErrorsTo != nil {
		bulkErr, ok := errors.AsType[mongo.BulkWriteException](err)
		if ok && bulkErr.WriteConcernError == nil {
			var shouldErr bool
			for _, writeErr := range bulkErr.WriteErrors {
				if writeErr.Index >= 0 && writeErr.Index < len(writeDocs) {
					_, err := opt.recordErrorsTo.InsertOne(ctx, writeError{
						ID: writeErrorID{
							DocumentID: srcDocIDs[writeErr.Index],
							Namespace:  ns,
						},
						Document:  writeDocs[writeErr.Index],
						Error:     writeErr.Error(),
						ErrorCode: writeErr.Code,
						Raw:       writeErr.Raw,
						Kind:      errType(writeErr.WriteError),
						Timestamp: time.Now(),
					})
					if err != nil && !mongo.IsDuplicateKeyError(err) {
						return fmt.Errorf("failed to record write error: %w", err)
					}
					if opt.logger != nil {
						opt.logger.Warnf("recorded write error: %s", writeErr.Error())
					}
				} else {
					shouldErr = true
				}
			}
			if !shouldErr {
				err = nil
			}
		}
	}
	if err != nil {
		return fmt.Errorf("failed to copy documents: %w", err)
	}
	return nil
}

// ingestBytesCap sets the high watermark for processing bytes from source
// before flushing data to avoid exploding memory consumption.
// The cap is only for source document bytes and actual consumption should
// be somewhere between 2-3x that (depending on transform).
const ingestBytesCap = 64 * 1024 * 1024

func CopyCollection[S, T any](
	ctx context.Context,
	dst, src *mongo.Collection,
	transform func(doc T) S,
	opts ...CopyOption,
) (int64, error) {
	opt := copyOptions{
		batchSize:  defaultBatchSize,
		findFilter: bson.D{},
	}
	for _, f := range opts {
		f(&opt)
	}
	if opt.batchSize <= 0 {
		return 0, fmt.Errorf("invalid batch size parameter %d", opt.batchSize)
	}
	writeDocs := make([]S, 0, opt.batchSize)
	srcDocIDs := make([]any, 0, opt.batchSize)
	cur, err := src.Find(ctx, opt.findFilter, opt.findOpts...)
	if err != nil {
		return 0, fmt.Errorf("failed to copy documents: %w", err)
	}
	defer cur.Close(ctx)

	N := int64(0)

	srcNamespace := src.Database().Name() + "." + src.Name()
	ingestBytes := 0
	for cur.Next(ctx) {
		var doc T
		srcDocID := cur.Current.Lookup("_id")
		err := cur.Decode(&doc)
		skip, err := handleDecodeError(ctx, opt, err, cur.Current, srcDocID, srcNamespace)
		if err != nil {
			return N, err
		} else if skip {
			continue
		}
		ingestBytes += len(cur.Current)
		writeDocs = append(writeDocs, transform(doc))
		srcDocIDs = append(srcDocIDs, srcDocID)
		if len(writeDocs) < cap(writeDocs) && ingestBytes < ingestBytesCap {
			continue
		}
		ingestBytes = 0
		_, err = dst.InsertMany(ctx, writeDocs, options.
			InsertMany().
			SetOrdered(false))
		err = handleBulkWriteException(ctx, opt, err, writeDocs, srcDocIDs, srcNamespace)
		if err != nil {
			return N, err
		}
		N += int64(len(writeDocs))
		if opt.batchProcessedHook != nil {
			err = opt.batchProcessedHook(ctx, srcDocIDs)
			if err != nil {
				return N, fmt.Errorf("error processing hook: %w", err)
			}
		}
		writeDocs = writeDocs[:0]
		srcDocIDs = srcDocIDs[:0]
	}
	if err := cur.Err(); err != nil {
		return N, fmt.Errorf("failed to read source documents: %w", err)
	}
	if len(writeDocs) > 0 {
		_, err = dst.InsertMany(ctx, writeDocs, options.
			InsertMany().
			SetOrdered(false))
		err = handleBulkWriteException(ctx, opt, err, writeDocs, srcDocIDs, srcNamespace)
		if err != nil {
			return N, err
		}
		N += int64(len(writeDocs))
		if opt.batchProcessedHook != nil {
			err = opt.batchProcessedHook(ctx, srcDocIDs)
			if err != nil {
				return N, fmt.Errorf("error processing hook: %w", err)
			}
		}
	}
	return N, nil
}

func CopyBulkWriteColleciton[T any](
	ctx context.Context,
	dst, src *mongo.Collection,
	writeModel func(doc T) mongo.WriteModel,
	opts ...CopyOption,
) (int64, error) {
	var N int64
	opt := copyOptions{
		batchSize:  defaultBatchSize,
		findFilter: bson.D{},
	}
	for _, f := range opts {
		f(&opt)
	}
	if opt.batchSize <= 0 {
		return N, fmt.Errorf("invalid batch size parameter %d", opt.batchSize)
	}
	writeModels := make([]mongo.WriteModel, 0, opt.batchSize)
	srcDocIDs := make([]any, 0, opt.batchSize)
	cur, err := src.Find(ctx, opt.findFilter, opt.findOpts...)
	if err != nil {
		return N, fmt.Errorf("failed to copy documents: %w", err)
	}
	defer cur.Close(ctx)
	srcNamespace := src.Database().Name() + "." + src.Name()
	ingestBytes := 0
	for cur.Next(ctx) {
		srcDocID := cur.Current.Lookup("_id")
		var doc T
		err := cur.Decode(&doc)
		skip, err := handleDecodeError(ctx, opt, err, cur.Current, srcDocID, srcNamespace)
		if err != nil {
			return N, err
		} else if skip {
			continue
		}
		ingestBytes += len(cur.Current)
		writeModels = append(writeModels, writeModel(doc))
		srcDocIDs = append(srcDocIDs, srcDocID)
		if len(writeModels) < cap(writeModels) && ingestBytes < ingestBytesCap {
			continue
		}
		ingestBytes = 0
		_, err = dst.BulkWrite(ctx, writeModels, options.BulkWrite().
			SetOrdered(false))
		err = handleBulkWriteException(ctx, opt, err, writeModels, srcDocIDs, srcNamespace)
		if err != nil {
			return N, err
		}
		N += int64(len(writeModels))
		if opt.batchProcessedHook != nil {
			err = opt.batchProcessedHook(ctx, srcDocIDs)
			if err != nil {
				return N, fmt.Errorf("error processing hook: %w", err)
			}
		}
		writeModels = writeModels[:0]
		srcDocIDs = srcDocIDs[:0]
	}
	if err := cur.Err(); err != nil {
		return N, fmt.Errorf("failed to read source documents: %w", err)
	}
	if len(writeModels) > 0 {
		_, err = dst.BulkWrite(ctx, writeModels, options.BulkWrite().
			SetOrdered(false))
		err = handleBulkWriteException(ctx, opt, err, writeModels, srcDocIDs, srcNamespace)
		if err != nil {
			return N, err
		}
		N += int64(len(writeModels))
		if opt.batchProcessedHook != nil {
			err = opt.batchProcessedHook(ctx, srcDocIDs)
			if err != nil {
				return N, fmt.Errorf("error processing hook: %w", err)
			}
		}
	}
	return N, nil
}
