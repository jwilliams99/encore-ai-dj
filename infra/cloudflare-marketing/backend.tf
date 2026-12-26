terraform {
  # State lives in Cloudflare R2 through its S3-compatible API. Supply the
  # bucket and endpoint at initialisation (infra/r2.tfbackend, see
  # infra/r2.tfbackend.example) and R2 credentials as AWS_ACCESS_KEY_ID and
  # AWS_SECRET_ACCESS_KEY. Locking uses a lock file beside the state.
  backend "s3" {
    key                         = "production/cloudflare-marketing.tfstate"
    region                      = "auto"
    use_lockfile                = true
    use_path_style              = true
    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
  }
}
