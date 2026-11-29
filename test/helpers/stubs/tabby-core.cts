// Stand-in for tabby-core: the config base classes, PlatformService and the default module (which declares <toggle>).
class ConfigProvider {
    defaults: unknown = {}
    platformDefaults: Record<string, unknown> = {}
}

class ConfigService {
    store: unknown = {}
    save (): Promise<void> { return Promise.resolve() }
}

class PlatformService {
    openExternal (_url: string): void { /* Tabby opens the URL in the system browser */ }
}

class TabbyCoreModule {}

module.exports = { __esModule: true, default: TabbyCoreModule, ConfigProvider, ConfigService, PlatformService }
