import { execFileSync } from 'child_process';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync
} from 'fs';
import { homedir, tmpdir } from 'os';
import { dirname, join, parse, relative, resolve } from 'path';
import { generate } from '../src/index';
import { OptionalOptions, RequiredOptions } from '../src/types/types';

jest.mock('child_process', () => ({
    execFileSync: jest.fn()
}));

const mockedExecFileSync = execFileSync as jest.Mock;

describe('generate', () => {
    let tempDir: string;
    let specPath: string;
    let outputDir: string;

    beforeEach(() => {
        jest.clearAllMocks();
        tempDir = mkdtempSync(join(tmpdir(), 'nestjs-openapi-wrapper-unit-'));
        specPath = join(tempDir, 'spec.yaml');
        outputDir = join(tempDir, 'generated');
        writeFileSync(specPath, 'openapi: 3.0.0');

        mockedExecFileSync.mockImplementation((_runtime: string, args: string[]) => {
            const generatedOutput = args[args.indexOf('-o') + 1];
            mkdirSync(generatedOutput, { recursive: true });
            writeFileSync(join(generatedOutput, 'generated.ts'), 'new output');
        });
    });

    afterEach(() => {
        rmSync(tempDir, { recursive: true, force: true });
        jest.restoreAllMocks();
    });

    it('resolves all paths and executes OpenAPI Generator with the current Node.js runtime', () => {
        const templateDir = join(tempDir, 'templates');
        const generatorIgnoreFile = join(tempDir, '.openapi-generator-ignore');
        mkdirSync(templateDir);
        writeFileSync(generatorIgnoreFile, '');

        const requiredOptions: RequiredOptions = {
            specPath,
            outputDir
        };
        const optionalOptions: OptionalOptions = {
            templateDir,
            additionalProperties: 'ap',
            globalProperty: 'gp',
            generatorIgnoreFile
        };

        generate(requiredOptions, optionalOptions);

        expect(mockedExecFileSync).toHaveBeenCalledTimes(1);
        const [runtime, args, spawnOptions] = mockedExecFileSync.mock.calls[0] as [string, string[], object];
        expect(runtime).toBe(process.execPath);
        expect(args[0]).toMatch(/[\\/]@openapitools[\\/]openapi-generator-cli[\\/]main\.js$/);
        expect(args.slice(1, 4)).toEqual([
            '--openapitools',
            resolve(__dirname, '..', 'openapitools.json'),
            'generate'
        ]);
        const generatorSpecPath = process.platform === 'win32'
            ? resolve(specPath).replace(/\\/g, '/')
            : resolve(specPath);
        expect(args).toEqual(expect.arrayContaining([
            '-i', generatorSpecPath,
            '-o', resolve(outputDir),
            '-t', resolve(templateDir),
            '--additional-properties=ap',
            '--global-property=gp',
            `--ignore-file-override=${resolve(generatorIgnoreFile)}`
        ]));
        expect(spawnOptions).toEqual(expect.objectContaining({ stdio: 'inherit' }));
    });

    it('uses a resolved custom OpenAPI Generator configuration when provided', () => {
        const generatorConfigPath = join(tempDir, 'openapitools.custom.json');
        const providedGeneratorConfigPath = relative(process.cwd(), generatorConfigPath);
        writeFileSync(generatorConfigPath, JSON.stringify({
            'generator-cli': { version: '7.28.0' }
        }));

        generate(
            { specPath, outputDir },
            { generatorConfigPath: providedGeneratorConfigPath }
        );

        const args = mockedExecFileSync.mock.calls[0][1] as string[];
        expect(args.slice(1, 4)).toEqual([
            '--openapitools',
            resolve(generatorConfigPath),
            'generate'
        ]);
    });

    it('warns with the resolved path and preserves obsolete files without clean output', () => {
        mkdirSync(outputDir);
        const obsoleteFile = join(outputDir, 'obsolete.ts');
        writeFileSync(obsoleteFile, 'old output');
        const consoleSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        generate({ specPath, outputDir });

        expect(readFileSync(obsoleteFile, 'utf8')).toBe('old output');
        expect(readFileSync(join(outputDir, 'generated.ts'), 'utf8')).toBe('new output');
        expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining(resolve(outputDir)));
    });

    it('passes the internal template flag when handler metadata propagation is disabled', () => {
        generate(
            { specPath, outputDir },
            { propagateHandlerMetadata: false }
        );

        const args = mockedExecFileSync.mock.calls[0][1] as string[];
        expect(args).toContain(
            '--additional-properties=' +
            'modelFileSuffix=.dto,modelSuffix=Dto,serviceFileSuffix=.api,serviceSuffix=Api,' +
            'xNestjsWrapperDisableHandlerMetadataPropagation=true'
        );
    });

    it('rejects the reserved handler metadata additional property', () => {
        expect(() => generate(
            { specPath, outputDir },
            {
                additionalProperties:
                    'custom=true,xNestjsWrapperDisableHandlerMetadataPropagation=true'
            }
        )).toThrow('is reserved by the wrapper');

        expect(mockedExecFileSync).not.toHaveBeenCalled();
    });

    it('replaces an existing output only after successful clean generation', () => {
        mkdirSync(outputDir);
        const obsoleteFile = join(outputDir, 'obsolete.ts');
        writeFileSync(obsoleteFile, 'old output');

        generate({ specPath, outputDir }, { isCleanOutputEnabled: true });

        expect(existsSync(obsoleteFile)).toBe(false);
        expect(readFileSync(join(outputDir, 'generated.ts'), 'utf8')).toBe('new output');
        const generatedOutput = mockedExecFileSync.mock.calls[0][1][mockedExecFileSync.mock.calls[0][1].indexOf('-o') + 1];
        expect(generatedOutput).not.toBe(resolve(outputDir));
        expect(dirname(generatedOutput)).toBe(dirname(resolve(outputDir)));
    });

    it('keeps the existing output untouched when generation fails', () => {
        mkdirSync(outputDir);
        const existingFile = join(outputDir, 'existing.ts');
        writeFileSync(existingFile, 'valid output');
        mockedExecFileSync.mockImplementationOnce(() => {
            throw new Error('generator failed');
        });

        expect(() => generate({ specPath, outputDir }, { isCleanOutputEnabled: true })).toThrow('generator failed');

        expect(readFileSync(existingFile, 'utf8')).toBe('valid output');
        expect(existsSync(join(outputDir, 'generated.ts'))).toBe(false);
    });

    it('restores the existing output when promotion of staged output fails', () => {
        mkdirSync(outputDir);
        const existingFile = join(outputDir, 'existing.ts');
        writeFileSync(existingFile, 'valid output');
        const fsModule = require('fs') as typeof import('fs');
        const realRenameSync = fsModule.renameSync;
        let renameCount = 0;
        const renameSpy = jest.spyOn(fsModule, 'renameSync').mockImplementation((oldPath, newPath) => {
            renameCount += 1;
            if (renameCount === 2) throw new Error('promotion failed');
            realRenameSync(oldPath, newPath);
        });

        expect(() => generate({ specPath, outputDir }, { isCleanOutputEnabled: true })).toThrow('promotion failed');
        renameSpy.mockRestore();

        expect(readFileSync(existingFile, 'utf8')).toBe('valid output');
        expect(existsSync(join(outputDir, 'generated.ts'))).toBe(false);
    });

    it('warns without failing when an obsolete backup cannot be removed', () => {
        mkdirSync(outputDir);
        writeFileSync(join(outputDir, 'existing.ts'), 'valid output');
        const fsModule = require('fs') as typeof import('fs');
        const rmSpy = jest.spyOn(fsModule, 'rmSync').mockImplementationOnce(() => {
            throw new Error('backup cleanup failed');
        });
        const consoleSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        expect(() => generate({ specPath, outputDir }, { isCleanOutputEnabled: true })).not.toThrow();
        rmSpy.mockRestore();

        expect(readFileSync(join(outputDir, 'generated.ts'), 'utf8')).toBe('new output');
        expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('Could not remove temporary directory'));
    });

    it('does not invoke the generator or touch existing output when preflight validation fails', () => {
        mkdirSync(outputDir);
        const existingFile = join(outputDir, 'existing.ts');
        writeFileSync(existingFile, 'valid output');
        const missingSpec = join(tempDir, 'missing.yaml');

        expect(() => generate(
            { specPath: missingSpec, outputDir },
            { isCleanOutputEnabled: true }
        )).toThrow(`OpenAPI input '${resolve(missingSpec)}'`);

        expect(mockedExecFileSync).not.toHaveBeenCalled();
        expect(readFileSync(existingFile, 'utf8')).toBe('valid output');
    });

    it.each([
        ['an empty path', '', 'Output directory must not be empty'],
        ['the current working directory', '.', 'current working directory'],
        ['a normalized current working directory', join('nested', '..'), 'current working directory'],
        ['the filesystem root', parse(process.cwd()).root, 'filesystem roots'],
        ['the user home', homedir(), 'user home directory']
    ])('rejects %s as a clean output', (_description, unsafeOutput, expectedMessage) => {
        expect(() => generate(
            { specPath, outputDir: unsafeOutput },
            { isCleanOutputEnabled: true }
        )).toThrow(expectedMessage);

        expect(mockedExecFileSync).not.toHaveBeenCalled();
    });

    it('rejects a clean output that contains the OpenAPI input', () => {
        const nestedSpec = join(outputDir, 'api', 'openapi.yaml');
        mkdirSync(dirname(nestedSpec), { recursive: true });
        writeFileSync(nestedSpec, 'openapi: 3.0.0');

        expect(() => generate(
            { specPath: nestedSpec, outputDir },
            { isCleanOutputEnabled: true }
        )).toThrow(`it contains the OpenAPI input '${resolve(nestedSpec)}'`);

        expect(mockedExecFileSync).not.toHaveBeenCalled();
        expect(readFileSync(nestedSpec, 'utf8')).toBe('openapi: 3.0.0');
    });

    it.each([
        ['template directory', { templateDir: join(tmpdir(), 'missing-wrapper-templates') }, 'Template directory'],
        ['generator ignore file', { generatorIgnoreFile: join(tmpdir(), 'missing-wrapper-ignore') }, 'Generator ignore file'],
        ['generator configuration', { generatorConfigPath: join(tmpdir(), 'missing-wrapper-openapitools.json') }, 'OpenAPI Generator configuration']
    ])('validates the %s before generation', (_description, options, expectedMessage) => {
        expect(() => generate(
            { specPath, outputDir },
            { ...options, isCleanOutputEnabled: true }
        )).toThrow(expectedMessage);

        expect(mockedExecFileSync).not.toHaveBeenCalled();
    });

    it('rejects a generator configuration path that is not a file', () => {
        const generatorConfigPath = join(tempDir, 'openapitools-config');
        mkdirSync(generatorConfigPath);

        expect(() => generate(
            { specPath, outputDir },
            { generatorConfigPath }
        )).toThrow(`OpenAPI Generator configuration '${resolve(generatorConfigPath)}' must be an accessible file`);

        expect(mockedExecFileSync).not.toHaveBeenCalled();
    });

    it('rejects an empty generator configuration path', () => {
        expect(() => generate(
            { specPath, outputDir },
            { generatorConfigPath: '' }
        )).toThrow('OpenAPI Generator configuration path must not be empty');

        expect(mockedExecFileSync).not.toHaveBeenCalled();
    });

    it.each([
        [
            'TRACE operations',
            `paths:\n  /diagnostics:\n    trace:\n      responses:\n        '200':\n          description: OK`,
            'TRACE operations are not supported'
        ],
        [
            'cookie parameters',
            `paths:\n  /sessions:\n    get:\n      parameters:\n        - name: session\n          in: cookie\n          schema:\n            type: string\n      responses:\n        '200':\n          description: OK`,
            'cookie parameters require application-specific cookie middleware'
        ],
        [
            'multipart request bodies',
            `paths:\n  /uploads:\n    post:\n      requestBody:\n        content:\n          multipart/form-data:\n            schema:\n              type: object\n      responses:\n        '204':\n          description: Uploaded`,
            "'multipart/form-data' request bodies require application-specific middleware"
        ],
        [
            'URL-encoded request bodies',
            `paths:\n  /forms:\n    post:\n      requestBody:\n        content:\n          application/x-www-form-urlencoded:\n            schema:\n              type: object\n      responses:\n        '204':\n          description: Submitted`,
            "'application/x-www-form-urlencoded' request bodies require application-specific middleware"
        ],
        [
            'OpenAPI 2 formData parameters',
            `swagger: '2.0'\npaths:\n  /forms:\n    post:\n      parameters:\n        - name: attachment\n          in: formData\n          type: string\n      responses:\n        '204':\n          description: Submitted`,
            'OpenAPI 2 formData parameters are not supported'
        ],
        [
            'multiple successful responses',
            `paths:\n  /jobs:\n    post:\n      responses:\n        '200':\n          description: Completed\n        '202':\n          description: Accepted`,
            'multiple successful responses (200, 202) cannot be represented by one static NestJS HTTP status'
        ],
        [
            'wildcard successful responses',
            `paths:\n  /jobs:\n    post:\n      responses:\n        '2XX':\n          description: Successful`,
            'wildcard 2XX responses cannot be represented by a static NestJS HTTP status'
        ],
        [
            'unsafe parameter names',
            `paths:\n  /reports:\n    get:\n      parameters:\n        - name: filter\\"key\n          in: query\n          schema:\n            type: string\n      responses:\n        '200':\n          description: OK`,
            'contains characters that cannot be represented safely in generated TypeScript'
        ]
    ])('rejects unsupported %s before generation', (_description, paths, expectedMessage) => {
        writeFileSync(specPath, `openapi: 3.0.3\ninfo:\n  title: Test\n  version: 1.0.0\n${paths}\n`);

        expect(() => generate({ specPath, outputDir })).toThrow(expectedMessage);

        expect(mockedExecFileSync).not.toHaveBeenCalled();
    });
});
