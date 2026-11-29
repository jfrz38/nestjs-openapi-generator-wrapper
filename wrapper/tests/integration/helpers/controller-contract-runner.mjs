import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import * as Nest from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

const generatedModule = await import(pathToFileURL(process.argv[2]).href);
const WidgetsApi = generatedModule.WidgetsApi ?? generatedModule.default?.WidgetsApi;
assert.equal(typeof WidgetsApi, 'function');

const HANDLER_METADATA = 'integration:handler-metadata';
let singletonParameters = [];
let requestScopedParameters = [];
let headCalled = false;
let optionsCalled = false;

class HandlerMetadataGuard {
    canActivate(context) {
        const metadata = Reflect.getMetadata(HANDLER_METADATA, context.getHandler());
        context.switchToHttp().getResponse().setHeader('x-handler-metadata', metadata ?? 'missing');
        return true;
    }
}
Nest.Injectable()(HandlerMetadataGuard);

class SingletonWidgetsController extends WidgetsApi {
    deleteJob() {}

    getWidget(...parameters) {
        singletonParameters = parameters;
        return { accepted: true };
    }

    headHealth() {
        headCalled = true;
    }

    optionsHealth() {
        optionsCalled = true;
    }
}
Nest.SetMetadata(HANDLER_METADATA, 'singleton')(
    SingletonWidgetsController.prototype,
    'getWidget',
    Object.getOwnPropertyDescriptor(SingletonWidgetsController.prototype, 'getWidget')
);
Nest.UseGuards(HandlerMetadataGuard)(
    SingletonWidgetsController.prototype,
    'getWidget',
    Object.getOwnPropertyDescriptor(SingletonWidgetsController.prototype, 'getWidget')
);
Nest.Controller('singleton')(SingletonWidgetsController);

class RequestScopedWidgetsController extends WidgetsApi {
    deleteJob() {}

    getWidget(...parameters) {
        requestScopedParameters = parameters;
        return { accepted: true };
    }

    headHealth() {}

    optionsHealth() {}
}
Nest.SetMetadata(HANDLER_METADATA, 'request-scoped')(
    RequestScopedWidgetsController.prototype,
    'getWidget',
    Object.getOwnPropertyDescriptor(RequestScopedWidgetsController.prototype, 'getWidget')
);
Nest.UseGuards(HandlerMetadataGuard)(
    RequestScopedWidgetsController.prototype,
    'getWidget',
    Object.getOwnPropertyDescriptor(RequestScopedWidgetsController.prototype, 'getWidget')
);
Nest.Controller('request-scoped')(RequestScopedWidgetsController);
Nest.Injectable({ scope: Nest.Scope.REQUEST })(RequestScopedWidgetsController);

const metadataProbe = new SingletonWidgetsController();
assert.notEqual(metadataProbe.doGetWidget, WidgetsApi.prototype.doGetWidget);
assert.equal(metadataProbe.doDeleteJob, WidgetsApi.prototype.doDeleteJob);

class TestModule {}
Nest.Module({
    controllers: [SingletonWidgetsController, RequestScopedWidgetsController],
    providers: [HandlerMetadataGuard]
})(TestModule);
const app = await NestFactory.create(TestModule, { logger: false });

try {
    await app.listen(0, '127.0.0.1');
    const baseUrl = await app.getUrl();
    const accepted = await fetch(`${baseUrl}/singleton/widgets/42?enabled=true&mode=strict&ratio=1.5`, {
        headers: { 'X-Retry-Count': '3' }
    });

    assert.equal(accepted.status, 202);
    assert.equal(accepted.headers.get('x-handler-metadata'), 'singleton');
    assert.deepEqual(await accepted.json(), { accepted: true });
    assert.deepEqual(singletonParameters.slice(0, 5), [42, true, 'strict', 1.5, 3]);

    const requestScoped = await fetch(`${baseUrl}/request-scoped/widgets/84?enabled=false&mode=strict&ratio=2.5`, {
        headers: { 'X-Retry-Count': '4' }
    });
    assert.equal(requestScoped.status, 202);
    assert.equal(requestScoped.headers.get('x-handler-metadata'), 'request-scoped');
    assert.deepEqual(await requestScoped.json(), { accepted: true });
    assert.deepEqual(requestScopedParameters.slice(0, 5), [84, false, 'strict', 2.5, 4]);

    assert.equal((await fetch(`${baseUrl}/singleton/widgets/42?mode=strict`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/singleton/widgets/42?enabled=not-a-boolean&mode=strict`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/singleton/jobs/job-1`, { method: 'DELETE' })).status, 204);
    assert.equal((await fetch(`${baseUrl}/singleton/health`, { method: 'HEAD' })).status, 204);
    assert.equal((await fetch(`${baseUrl}/singleton/health`, { method: 'OPTIONS' })).status, 204);
    assert.equal(headCalled, true);
    assert.equal(optionsCalled, true);
} finally {
    await app.close();
}
