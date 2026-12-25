# ------------------------------------------------------------------ Static assets for the CDN
# CD uploads each release's hashed Next.js assets here (never deleting old ones), so pages from
# any version still being served during a rolling deploy can load their JS/CSS.
# Public JS/CSS only (no customer data), so SSE-S3 is sufficient; a KMS key would also need a
# CloudFront key-policy grant for no security gain.
#trivy:ignore:AWS-0132
resource "aws_s3_bucket" "static" {
  bucket = "${var.name}-static-${local.account_id}"
  tags   = local.tags
}

#trivy:ignore:AWS-0132
resource "aws_s3_bucket_server_side_encryption_configuration" "static" {
  bucket = aws_s3_bucket.static.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_s3_bucket_public_access_block" "static" {
  bucket                  = aws_s3_bucket.static.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "static" {
  bucket = aws_s3_bucket.static.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_lifecycle_configuration" "static" {
  bucket = aws_s3_bucket.static.id
  rule {
    id     = "expire-very-old-assets"
    status = "Enabled"
    filter {}
    expiration { days = 365 }
  }
}

# Only this environment's CloudFront distribution may read the assets (Origin Access Control).
data "aws_iam_policy_document" "static" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.static.arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.this.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "static" {
  bucket     = aws_s3_bucket.static.id
  policy     = data.aws_iam_policy_document.static.json
  depends_on = [aws_s3_bucket_public_access_block.static]
}
