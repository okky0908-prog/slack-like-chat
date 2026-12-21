#!/bin/sh
# LocalStack の起動が済んだときに、手元のバケットを作る（compose.yaml。名前はサーバーの既定 S3_BUCKET と同じ）。
# LocalStack は止めると中身が消えるので、起動のたびに作り直す
set -eu
awslocal s3 mb s3://chat-local
