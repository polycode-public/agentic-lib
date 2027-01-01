<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026-2027 Polycode Limited -->

# Other places for the package

Each one is off until a person asks for it. Write its file, put the names of this repository in the places `OWNER`, `NAME` and `PACKAGE`, and merge it to main. Each workflow starts by hand on the tag of a release, after the workflow `npm-release` is green for that tag:

```sh
gh workflow run <file> --ref vN.N.N
```

GitHub starts a workflow by hand only when its file is on main, and it runs the file as it is at the tag. So the first tag that works is one made after the merge.

## GitHub Packages

For people who read packages with their GitHub account. The scope of the package must be the owner of the repository. A reader needs a token of GitHub, also for a public package. File `.github/workflows/github-packages.yml`:

```yaml
# Publishes the version of the tag on GitHub Packages, with the token of the run.
name: github-packages

on:
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: github-packages
  cancel-in-progress: false

jobs:
  publish:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    permissions:
      contents: read
      packages: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7
        with:
          node-version-file: .nvmrc
          package-manager-cache: false
      - run: bin/npm-release check "$GITHUB_REF_NAME"
      # The file that npm has goes to GitHub, so that both places hold the same one.
      - name: Publish the file of npm on GitHub Packages
        env:
          NODE_AUTH_TOKEN: ${{ github.token }}
        run: |
          set -euo pipefail
          name=$(node -p "require('./package.json').name")
          version=$(node -p "require('./package.json').version")
          cd "$RUNNER_TEMP"
          file=$(npm pack "$name@$version" --silent)
          # npm puts the value in place of ${NODE_AUTH_TOKEN} when it reads the file.
          echo '//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}' >.npmrc
          if npm view "$name@$version" version "--@${GITHUB_REPOSITORY_OWNER}:registry=https://npm.pkg.github.com" >/dev/null 2>&1; then
            echo "GitHub Packages has $name@$version already"
          else
            npm publish "./$file" --registry=https://npm.pkg.github.com --provenance=false
          fi
```

## A container

For people with no Node.js, and for a service that starts images. The image installs the package from npm. File `Dockerfile`:

```dockerfile
FROM node:24-slim
ARG VERSION
RUN npm install --global --no-audit --no-fund PACKAGE@${VERSION}
USER node
ENTRYPOINT ["NAME"]
```

`PACKAGE` is the name on npm and `NAME` is the program. File `.github/workflows/container.yml`:

```yaml
# Builds the image of the tag from the package on npm, runs it, and pushes it to the registry of GitHub.
name: container

on:
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: container
  cancel-in-progress: false

jobs:
  publish:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    permissions:
      contents: read
      packages: write
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7
        with:
          node-version-file: .nvmrc
          package-manager-cache: false
      - run: bin/npm-release check "$GITHUB_REF_NAME"
      - name: Build the image, run it and push it
        env:
          GITHUB_TOKEN: ${{ github.token }}
        run: |
          set -euo pipefail
          # An image name has small letters alone.
          image="ghcr.io/${GITHUB_REPOSITORY,,}"
          version="${GITHUB_REF_NAME#v}"
          docker build --build-arg "VERSION=$version" --tag "$image:$version" .
          docker run --rm "$image:$version" --help
          echo "$GITHUB_TOKEN" | docker login ghcr.io --username "$GITHUB_ACTOR" --password-stdin
          docker push "$image:$version"
```

The first image is private. A person makes it public on the page of the package on GitHub, under Package settings.

## The MCP registry

For a package that is an MCP server. The registry holds `server.json`, and it reads the package on npm to see that both have one owner:

1. Put `"mcpName": "io.github.OWNER/NAME"` in `package.json`. The registry looks for it in the published version, so a release comes first.
2. Write `server.json`. `mcp-publisher init` makes a first one. Its `name` is the value of `mcpName`, and its two versions are the version of the package.
3. File `.github/workflows/mcp-registry.yml`:

```yaml
# Publishes server.json in the MCP registry, by GitHub OIDC with no token.
name: mcp-registry

on:
  workflow_dispatch:

permissions:
  contents: read

concurrency:
  group: mcp-registry
  cancel-in-progress: false

jobs:
  publish:
    runs-on: ubuntu-24.04
    timeout-minutes: 15
    permissions:
      contents: read
      id-token: write
    env:
      MCP_PUBLISHER: v1.8.9
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7
        with:
          persist-credentials: false
      - uses: sigstore/cosign-installer@881c63bd87e38389154debd8331404ce7ca8a3ab # v4.1.4
      - name: Get mcp-publisher, and verify who built it
        run: |
          set -euo pipefail
          file=mcp-publisher_linux_amd64.tar.gz
          from="https://github.com/modelcontextprotocol/registry/releases/download/$MCP_PUBLISHER"
          cd "$RUNNER_TEMP"
          curl -fsSLO "$from/$file"
          curl -fsSLO "$from/$file.sigstore.json"
          cosign verify-blob "$file" --bundle "$file.sigstore.json" \
            --certificate-oidc-issuer https://token.actions.githubusercontent.com \
            --certificate-identity "https://github.com/modelcontextprotocol/registry/.github/workflows/release.yml@refs/tags/$MCP_PUBLISHER"
          tar -xzf "$file" mcp-publisher
      - name: Publish server.json
        run: |
          set -euo pipefail
          "$RUNNER_TEMP/mcp-publisher" validate server.json
          "$RUNNER_TEMP/mcp-publisher" login github-oidc
          "$RUNNER_TEMP/mcp-publisher" publish server.json
```

## Homebrew

For people on a Mac who install commands with `brew`. A formula stands in a repository of its own, `OWNER/homebrew-tap`, and a person then runs `brew install OWNER/tap/NAME`. A workflow here cannot write there without a token, so a session with access to both opens a pull request there after each release. File `Formula/NAME.rb`, where the class is the name with capital letters and no hyphens:

```ruby
class Name < Formula
  desc "What the program does"
  homepage "https://github.com/OWNER/NAME"
  url "https://registry.npmjs.org/PACKAGE/-/NAME-1.0.0.tgz"
  sha256 "the output of the command below"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  test do
    system bin/"NAME", "--help"
  end
end
```

`npm view PACKAGE@1.0.0 dist.tarball` gives `url`, and `curl -fsSL <url> | shasum -a 256` gives `sha256`. Before the pull request, run `brew install --build-from-source` and `brew test` on the formula.
