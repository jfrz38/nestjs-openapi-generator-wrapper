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

Consequently, a custom decorator applied directly to `getUsers` stores metadata
on the implementation method, where a guard inspecting the HTTP handler will
not find it:

```ts
@RequiresPermissions('users:read')
protected getUsers(
  _request: Request,
  _response: Response,
): UserDto[] {
  return [];
}
```

If the guard expects method-level metadata, the decorator can redirect it to
the generated `do...` handler:

```ts
import 'reflect-metadata';

const GENERATED_HANDLER_PREFIX = 'do';

export function SetGeneratedHandlerMetadata(
  metadataKey: string | symbol,
  metadataValue: unknown,
): MethodDecorator {
  return (target, propertyKey) => {
    if (typeof propertyKey !== 'string') {
      throw new TypeError('Generated API methods must use string names');
    }

    const handlerName =
      GENERATED_HANDLER_PREFIX +
      propertyKey.charAt(0).toUpperCase() +
      propertyKey.slice(1);
    const handler = Reflect.get(target, handlerName);

    if (typeof handler !== 'function') {
      throw new TypeError(`Generated handler "${handlerName}" was not found`);
    }

    Reflect.defineMetadata(metadataKey, metadataValue, handler);
  };
}
```

Build application-specific decorators on top of that helper:

```ts
export const PERMISSIONS_METADATA = Symbol('permissions');

export function RequiresPermissions(
  ...permissions: string[]
): MethodDecorator {
  return SetGeneratedHandlerMetadata(PERMISSIONS_METADATA, permissions);
}
```

A guard can then read the value from `context.getHandler()`. This pattern
assumes one application implementation per generated API class because the
concrete handler is inherited from that class. If several subclasses need
different values for the same operation, prefer class-level metadata and have
the guard inspect both `context.getClass()` and `context.getHandler()`.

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
