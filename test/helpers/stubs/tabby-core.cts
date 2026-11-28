// Stand-in for tabby-core: the config base classes and the default module (which declares <toggle>).
class ConfigProvider {
    defaults: unknown = {}
    platformDefaults: Record<string, unknown> = {}
}

class ConfigService {
    store: unknown = {}
    save (): Promise<void> { return Promise.resolve() }
}

class TabbyCoreModule {}

module.exports = { __esModule: true, default: TabbyCoreModule, ConfigProvider, ConfigService }
