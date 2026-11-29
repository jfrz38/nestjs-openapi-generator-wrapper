# NestJS OpenAPI Generator Wrapper

[![npm version](https://img.shields.io/npm/v/@jfrz38/nestjs-open-api-generator-wrapper)](https://www.npmjs.com/package/@jfrz38/nestjs-open-api-generator-wrapper)
[![Build and tests](https://img.shields.io/github/actions/workflow/status/jfrz38/nestjs-openapi-generator-wrapper/protect-branch.yml?branch=develop&label=build%20%26%20tests)](https://github.com/jfrz38/nestjs-openapi-generator-wrapper/actions/workflows/protect-branch.yml)
[![Integration tests](https://img.shields.io/github/actions/workflow/status/jfrz38/nestjs-openapi-generator-wrapper/integration_tests.yml?branch=develop&label=integration)](https://github.com/jfrz38/nestjs-openapi-generator-wrapper/actions/workflows/integration_tests.yml)
[![npm downloads](https://img.shields.io/npm/dm/@jfrz38/nestjs-open-api-generator-wrapper)](https://www.npmjs.com/package/@jfrz38/nestjs-open-api-generator-wrapper)
[![license](https://img.shields.io/npm/l/@jfrz38/nestjs-open-api-generator-wrapper)](LICENSE)

An opinionated wrapper around
[`openapi-generator`](https://www.npmjs.com/package/@openapitools/openapi-generator-cli)
that generates abstract NestJS controllers and validated DTOs from an OpenAPI
contract.

The generated controllers own the HTTP routes, decorators, parameter conversion,
status codes, and validation. Your controllers extend them and implement the
application behavior. A contract change that is not implemented becomes a
TypeScript compilation error.

> This project intentionally favors a Java/Spring Boot-style generated contract
> over idiomatic handwritten NestJS controllers. It is not a replacement for
> every `typescript-nestjs` OpenAPI Generator workflow.

## Installation

Requirements:

- Node.js 24 or newer.
- Java 11 or newer. The main integration suite uses JDK 17, and compatibility
  tests also cover Java 11 and 25.
- A NestJS application using the Express platform.
- `class-validator` available at runtime because generated DTOs import it.

Install the wrapper as a development dependency and `class-validator` as an
application dependency:

```bash
npm install class-validator
npm install -D @jfrz38/nestjs-open-api-generator-wrapper
```

By default, the package uses its bundled configuration, which pins
`@openapitools/openapi-generator-cli` 2.42.0 and Java OpenAPI Generator 7.28.0.
An alternative configuration is used only when it is explicitly selected with
`--generator-config` or the equivalent library option.

## Quick start

Generate controllers and DTOs from an OpenAPI document:

```bash
npx @jfrz38/nestjs-open-api-generator-wrapper \
  --input ./api/openapi.yaml \
  --output ./src/generated \
  --clean-output
```

For a document with a `Users` tag and a `User` schema, the output includes:

```text
src/generated/
├── api/
│   └── users.api.ts
└── model/
    └── user.dto.ts
```

Extend the generated controller and implement its protected methods:

```ts
import { Injectable } from '@nestjs/common';
import { UsersApi } from './generated/api/users.api';
import { UserDto } from './generated/model/user.dto';

@Injectable()
export class MyUserController extends UsersApi {
  protected getUsers(): UserDto[] {
    return [];
  }
}
```

The generated abstract signature includes `Request` and `Response` as its final
parameters, but an override may omit them when unused. A constructor is also
unnecessary unless the implementation injects dependencies.

Register `MyUserController` in a NestJS module. The inherited concrete handler
keeps the route and HTTP behavior aligned with the OpenAPI operation.

Custom NestJS metadata can be declared directly on protected implementations.
Generated controllers propagate metadata from decorators such as `SetMetadata`,
`Reflector.createDecorator`, `UseGuards`, and `UseInterceptors` to the concrete
handler returned by `ExecutionContext.getHandler()`. Each controller instance
uses an isolated handler, so separate subclasses can declare different values.
Propagation is enabled by default. Disable it globally for a generation run
with `--no-handler-metadata-propagation` when compatibility with the previous
handler behavior is required; regenerate existing controllers after changing
this option.

See [`example/`](example/) for a complete contract and its generated output.

## How generation works

The wrapper always runs the `typescript-nestjs` generator with bundled
templates and defaults. It generates only `api/` and `model/` by default.

At the OpenAPI Generator level, those defaults correspond to this invocation
after copying the bundled templates, ignore file, and pinned
`openapitools.json` to the paths shown:

```bash
openapi-generator-cli --openapitools ./openapitools.json generate \
  --generator-name typescript-nestjs \
  --input-spec ./api/openapi.yaml \
  --output ./src/generated \
  --template-dir ./openapi-templates \
  --ignore-file-override ./.openapi-generator-ignore \
  --additional-properties=modelFileSuffix=.dto,modelSuffix=Dto,serviceFileSuffix=.api,serviceSuffix=Api \
  --global-property=apis,models
```

The wrapper additionally performs input and contract validation, selects the
bundled generator configuration by default, and applies safe output replacement
when `--clean-output` is enabled.

Generated controllers:

- expose one protected abstract method for every tagged operation;
- contain the concrete NestJS route handler and decorators;
- pass Express `Request` and `Response` as the final method parameters;
- convert integer, number, and boolean path, query, and header values;
- return HTTP 400 for missing or invalid required parameters;
- preserve the single declared concrete `2xx` response status.

Generated DTOs:

- use `class-validator` decorators;
- distinguish integers from other numbers;
- enforce enum membership, nested values, array elements, and `uniqueItems`;
- distinguish optional properties from nullable properties;
- compile with strict property initialization.

Every operation must have a tag because tags determine the generated controller
classes.

## CLI reference

```text
nestjs-openapi-wrapper --input <spec> --output <dir> [options]
```

| Option | Required | Default | Description |
| --- | --- | --- | --- |
| `-i, --input <spec>` | Yes | — | OpenAPI file |
| `-o, --output <dir>` | Yes | — | Generated output directory |
| `-t, --templates <dir>` | No | Bundled templates | Custom Mustache templates |
| `--additional-properties <value>` | No | `modelFileSuffix=.dto,modelSuffix=Dto,serviceFileSuffix=.api,serviceSuffix=Api` | OpenAPI Generator additional properties |
| `--global-property <value>` | No | `apis,models` | OpenAPI Generator global properties |
| `--ignore-file-override <path>` | No | Bundled ignore file | Custom OpenAPI ignore file |
| `--no-handler-metadata-propagation` | No | Propagation enabled | Generate controllers without copying application method metadata to route handlers |
| `--generator-config <path>` | No | Bundled `openapitools.json` | Custom OpenAPI Generator configuration file |
| `--clean-output` | No | `false` | Safely replace the output after successful generation |

Select a consumer-owned OpenAPI Generator configuration explicitly:

```bash
nestjs-openapi-wrapper \
  --input ./api/openapi.yaml \
  --output ./src/generated \
  --generator-config ./config/openapitools.json
```

The wrapper does not discover an `openapitools.json` from the consumer's current
directory. Without this option, it always uses the file bundled in the package.
The supplied path must identify an accessible file.

The library API exposes the same opt-in behavior:

```ts
import { generate } from '@jfrz38/nestjs-open-api-generator-wrapper';

generate(
  { specPath: './api/openapi.yaml', outputDir: './src/generated' },
  { generatorConfigPath: './config/openapitools.json' },
);
```

Alternative OpenAPI Generator configurations and versions are the consumer's
responsibility. They may be incompatible with the wrapper's templates or
generated contract and are not part of the wrapper's officially tested
compatibility guarantees. Those guarantees apply to the bundled configuration
and pinned version.

Without `--clean-output`, generation writes into the existing directory:
matching files can be overwritten while obsolete files remain.

With `--clean-output`, the wrapper validates every input first, generates into a
temporary sibling directory, and replaces the destination only after generation
succeeds. It rejects filesystem roots, the user home, the current working
directory and its ancestors, and output directories containing the OpenAPI
input.

Library consumers can select the same compatibility behavior explicitly:

```ts
generate(
  { specPath: './api/openapi.yaml', outputDir: './src/generated' },
  { propagateHandlerMetadata: false },
);
```

The setting applies to the whole generation run. It does not add a runtime
switch or per-controller configuration.

Add generated sources to the consuming application's TypeScript configuration:

```json
{
  "include": ["src/**/*.ts", "src/generated/**/*.ts"]
}
```

Whether generated files belong in version control depends on the deployment
workflow. Ignore them when every build regenerates them; commit them when the
build environment does not run Java and generation is an explicit reviewed
step.

## Supported OpenAPI contract

The integration suite covers OpenAPI 3.0.3 and 3.1.0. Swagger 2.0 is outside the
supported wrapper contract, even if the underlying generator can parse it.

| Area | Supported contract |
| --- | --- |
| HTTP methods | `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS` |
| Parameters | Path, query, and header parameters |
| Request bodies | JSON |
| Responses | One concrete `2xx` response per operation |
| Schemas | DTO validation, typed `additionalProperties` maps, and `allOf` inheritance |

Generation rejects these constructs with an actionable error:

- `TRACE`;
- cookie parameters;
- `multipart/form-data`;
- `application/x-www-form-urlencoded`;
- wildcard `2XX` responses or operations with multiple successful responses.

Nested validation applies when nested values are DTO instances, as required by
`class-validator`. Applications receiving plain objects must configure their
transformation strategy, commonly through NestJS `ValidationPipe`.

These are the wrapper's tested guarantees, not the complete feature set of the
pinned `typescript-nestjs` generator.

## Using in production

The generated source must be available before the NestJS application is
compiled. Generate it during the build, or provide previously generated and
reviewed files as an explicit build input.

### Generate during the Docker build

A multi-stage build can run the wrapper with Java and development dependencies,
compile the generated source, and copy only runtime dependencies and `dist` into
the final image.

The example below assumes this layout:

```text
.
├── Dockerfile
├── api/
│   └── openapi.yaml
└── code/
    ├── package.json
    ├── pnpm-lock.yaml
    ├── pnpm-workspace.yaml
    ├── src/
    └── tsconfig.json
```

The application `package.json` defines these scripts:

```json
{
  "packageManager": "pnpm@11.1.3",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "generate:openapi": "nestjs-openapi-wrapper --input ../api/openapi.yaml --output ./src/generated --clean-output"
  }
}
```

pnpm 11 requires build scripts to be explicitly allowed. Keep the OpenAPI
launcher in `code/pnpm-workspace.yaml`:

```yaml
allowBuilds:
  '@nestjs/core': true
  '@openapitools/openapi-generator-cli': true
```

Use a Dockerfile like this:

```Dockerfile
# syntax=docker/dockerfile:1.7

# Shared Node.js and pnpm toolchain for dependency, generation, and build stages.
# The digest makes the build reproducible across supported platforms.
FROM node:24-bookworm@sha256:49f7adaf9f1574bc45c20ea317139b39a59d7e758d0e93745e112fd85cb42623 AS base

ARG PNPM_VERSION=11.1.3
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV CI=true

RUN corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /usr/src/app/code

# Install all dependencies, including the wrapper and build tools.
# Copy manifests first so application source changes reuse this layer.
FROM base AS dependencies
COPY code/package.json code/pnpm-lock.yaml code/pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# Create a separate production-only dependency tree for the runtime image.
# Installing it independently avoids copying or pruning development dependencies.
FROM base AS production-dependencies
COPY code/package.json code/pnpm-lock.yaml code/pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --prod --frozen-lockfile

# Java is needed only while OpenAPI Generator creates the TypeScript sources.
# This stage is discarded after its generated output is copied into the builder.
FROM dependencies AS generator
RUN apt-get update \
    && apt-get install -y --no-install-recommends default-jre-headless \
    && rm -rf /var/lib/apt/lists/*

# Copy the contract separately so only contract changes invalidate generation.
COPY api/openapi.yaml /usr/src/app/api/openapi.yaml
RUN pnpm run generate:openapi

# Compile the application against the sources produced in the generator stage.
FROM dependencies AS builder
COPY code/ ./
COPY --from=generator /usr/src/app/code/src/generated ./src/generated
RUN pnpm run build

# Start again from a smaller Node.js image. Java, pnpm, source files, the
# generator, and development dependencies are not copied into this stage.
FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS production

ENV NODE_ENV=production
WORKDIR /usr/src/app/code

# Copy only the dependencies and compiled files required at runtime.
COPY --from=production-dependencies --chown=node:node /usr/src/app/code/node_modules ./node_modules
COPY --from=builder --chown=node:node /usr/src/app/code/dist ./dist
COPY --chown=node:node code/package.json ./

# Run the application without root privileges.
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
```

Java, the generator, and development dependencies remain outside the production
image. Adapt the source paths, build command, runtime assets, port, and entry
point to the consuming application.

The Node images are pinned by multi-platform digest for reproducible builds.
Update their tags and digests deliberately to receive Node and Debian security
updates.

### Other deployment workflows

- **Generate before the image build:** commit or otherwise provide reviewed
  generated sources, then build without Java.
- **Use OpenAPI Generator directly:** copy the templates from
  [`wrapper/src/templates`](wrapper/src/templates) and reproduce the defaults
  from [`wrapper/src/config/default-config.ts`](wrapper/src/config/default-config.ts).

## License

Licensed under the [MIT License](LICENSE).
