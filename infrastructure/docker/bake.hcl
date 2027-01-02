# The production images, for `docker buildx bake -f infrastructure/docker/bake.hcl`.
# Add `--load` to get them into the local Docker, `--push` to send them to the registry.

variable "RELEASE_VERSION" {
  default = "local"
}

# `<prefix>-server`, `<prefix>-web` and `<prefix>-backup`, e.g. ghcr.io/your-org/unsealed-crm.
variable "IMAGE_PREFIX" {
  default = "unsealed-crm"
}

# Commit the images were built from.
variable "REVISION" {
  default = ""
}

# Address of the repository. GitHub uses it to show the packages next to the code.
variable "SOURCE_URL" {
  default = ""
}

group "default" {
  targets = ["server", "web", "backup"]
}

target "image" {
  name = image
  matrix = {
    image = ["server", "web", "backup"]
  }
  context    = "."
  dockerfile = "Dockerfile"
  target     = image
  tags       = ["${IMAGE_PREFIX}-${image}:${RELEASE_VERSION}"]
  args = {
    RELEASE_VERSION = RELEASE_VERSION
  }
  labels = {
    "org.opencontainers.image.title"    = "unsealed-crm-${image}"
    "org.opencontainers.image.version"  = RELEASE_VERSION
    "org.opencontainers.image.revision" = REVISION
    "org.opencontainers.image.source"   = SOURCE_URL
  }
}
