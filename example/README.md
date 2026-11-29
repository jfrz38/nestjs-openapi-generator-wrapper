# Generation example

This directory contains a small OpenAPI 3.0.3 contract and the output generated
from it.

From the repository root, rebuild the package and regenerate the example with:

```bash
make generate-example
```

From a project that has the published package installed, the equivalent command
is:

```bash
npx @jfrz38/nestjs-open-api-generator-wrapper \
  --input ./example/openapi.yml \
  --output ./example/generated \
  --clean-output
```

`--clean-output` validates the inputs, generates into a temporary sibling
directory, and replaces obsolete output only after generation succeeds.

The generated folders are:

- [`generated/api`](generated/api): one abstract NestJS controller per OpenAPI
  tag;
- [`generated/model`](generated/model): DTOs generated from the component
  schemas.

### Generated controller behavior

- Each OpenAPI tag produces an abstract controller class.
- Each operation produces a protected abstract method that the application must
  implement. A missing implementation fails TypeScript compilation.
- The generated concrete handler owns the HTTP path, verb, success status,
  parameter decorators, and parameter conversion.
- Missing or invalid required transport parameters produce HTTP 400 before the
  protected application method is called.
- Generated controllers use NestJS `ValidationPipe` for request DTO validation.
- `Request` and `Response` are the final required parameters in the generated
  protected contract. TypeScript allows an override to omit unused trailing
  parameters.

### Generated DTO behavior

- DTO properties are generated as `readonly` transport values.
- `class-validator` decorators reflect supported OpenAPI constraints, including
  types, enum membership, array elements, uniqueness, and nested DTOs.
- Optional and nullable properties retain different contracts.
- Nested validation expects DTO instances. Applications receiving plain objects
  must configure their transformation strategy.

## Implement a generated controller

Extend the generated class and implement each protected method:

```ts
import { Injectable } from '@nestjs/common';
import { UsersApi } from './generated/api/users.api';
import { UserDto } from './generated/model/user.dto';

@Injectable()
export class UsersController extends UsersApi {
  protected getUsers(): UserDto[] {
    return [];
  }
}
```

Register the implementation in a module:

```ts
import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';

@Module({ controllers: [UsersController] })
export class UsersModule {}
```

The generated contract includes `Request` and `Response`, but this override
omits them because it does not use them. Implementations that need access to the
transport objects can declare the complete signature:

```ts
import type { Request, Response } from 'express';

protected getUsers(
  request: Request,
  response: Response,
): UserDto[] {
  return [];
}
```

## Production-oriented implementation

The application controller can inject use cases and mappers while leaving the
HTTP route definition in generated code:

```ts
import { Injectable, UseGuards } from '@nestjs/common';
import { UsersApi } from './generated/api/users.api';
import { UserDto } from './generated/model/user.dto';
import { AuthorityGuard } from './auth/authority.guard';
import { RequiresPermissions } from './auth/requires-permissions.decorator';
import { ObtainUsersUseCase } from './application/obtain-users.use-case';
import { UserDtoMapper } from './mappers/user-dto.mapper';

@Injectable()
@UseGuards(AuthorityGuard)
export class UsersController extends UsersApi {
  constructor(
    private readonly mapper: UserDtoMapper,
    private readonly obtainUsers: ObtainUsersUseCase,
  ) {
    super();
  }

  @RequiresPermissions('users:read')
  protected async getUsers(): Promise<UserDto[]> {
    const users = await this.obtainUsers.execute();
    return users.map((user) => this.mapper.toDto(user));
  }
}
```

The implementation does not choose the HTTP path or verb. Its responsibilities
are authorization metadata, application orchestration, and mapping application
models to transport DTOs.

## Custom decorators and handler metadata

NestJS guards, interceptors, and other discovery mechanisms usually read
metadata from the concrete route handler returned by
`ExecutionContext.getHandler()`. In this generated structure, that handler is
`doGetUsers`, not the protected `getUsers` method implemented by the
application.

Generated controllers automatically copy function metadata from the application
method to an instance-specific concrete handler. Custom decorators can therefore
be applied directly to `getUsers`:

```ts
@RequiresPermissions('users:read')
protected getUsers(
  _request: Request,
  _response: Response,
): UserDto[] {
  return [];
}
```

Application-specific decorators can use the standard NestJS metadata APIs:

```ts
import { SetMetadata } from '@nestjs/common';

export const PERMISSIONS_METADATA = Symbol('permissions');

export function RequiresPermissions(
  ...permissions: string[]
): MethodDecorator {
  return SetMetadata(PERMISSIONS_METADATA, permissions);
}
```

A guard can then read the value from `context.getHandler()`. Each controller
instance receives its own concrete handlers, so several subclasses of the same
generated API can use different metadata values without interfering.

This propagation covers metadata stored on the implementation function, as
done by NestJS `SetMetadata`, `Reflector.createDecorator`, `UseGuards`,
`UseInterceptors`, `UseFilters`, and `UsePipes`. Class-level metadata continues
to work normally. Implement decorated operations as prototype methods; metadata
on arrow-function fields initialized after `super()` is not available while
the generated base constructor runs. Tools that inspect only class prototypes
instead of NestJS runtime handlers are outside this guarantee.

Metadata propagation is enabled by default. To preserve the previous generated
handler behavior for every controller in one generation run, disable it and
regenerate:

```bash
npx @jfrz38/nestjs-open-api-generator-wrapper \
  --input ./example/openapi.yml \
  --output ./example/generated \
  --no-handler-metadata-propagation \
  --clean-output
```

The library API exposes the equivalent option:

```ts
generate(
  { specPath: './example/openapi.yml', outputDir: './example/generated' },
  { propagateHandlerMetadata: false },
);
```

When disabled, decorators on `getUsers` are not copied to `doGetUsers`.
Class-level metadata still works normally. This is a generation-time,
all-controllers compatibility option rather than a runtime or per-operation
switch.

## What the generated controller owns

[`generated/api/users.api.ts`](generated/api/users.api.ts) contains both the
abstract application contract and the concrete HTTP handler:

```ts
import * as Nest from '@nestjs/common';
import type { Request, Response } from 'express';
import { UserDto } from '../model/user.dto';

@Nest.Controller()
@Nest.UsePipes(Nest.ValidationPipe)
export abstract class UsersApi {
  protected abstract getUsers(
    request: Request,
    response: Response,
  ): UserDto[] | Promise<UserDto[]>;

  @Nest.HttpCode(200)
  @GetUsersPath()
  async doGetUsers(
    @Nest.Req() request: Request,
    @Nest.Res({ passthrough: true }) response: Response,
  ): Promise<UserDto[]> {
    return this.getUsers(request, response);
  }
}

function GetUsersPath(): MethodDecorator {
  const path = '/users'.replace(
    /\$\{encodeURIComponent\(\w+\((\w+)\)\)\}/g,
    ':$1',
  );
  return Nest.Get(path);
}
```

What happens when NestJS handles `GET /users`:

1. `doGetUsers` is the concrete HTTP handler discovered by NestJS.
2. Its generated decorators define the path, HTTP verb, and status code.
3. NestJS supplies `Request` and `Response` and runs the configured validation
   pipe.
4. `doGetUsers` delegates to the protected `getUsers` method.
5. The application implementation returns transport DTOs without redefining the
   route.

Generated DTOs, such as
[`generated/model/user.dto.ts`](generated/model/user.dto.ts), contain the
`class-validator` metadata derived from the OpenAPI schema. Map those transport
DTOs to application or domain models where that boundary is useful.
