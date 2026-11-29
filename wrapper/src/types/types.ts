export type OptionalOptions = {
    templateDir?: string;
    additionalProperties?: string;
    globalProperty?: string;
    generatorIgnoreFile?: string;
    generatorConfigPath?: string;
    isCleanOutputEnabled?: boolean;
    propagateHandlerMetadata?: boolean;
}

export type RequiredOptions = {
    specPath: string,
    outputDir: string,
}
