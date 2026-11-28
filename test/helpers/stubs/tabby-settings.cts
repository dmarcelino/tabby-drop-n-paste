// Stand-in for tabby-settings: the base class of a Settings sidebar entry.
class SettingsTabProvider {
    id = ''
    icon = ''
    title = ''
    weight = 0
    prioritized = false
    getComponentType (): unknown { return null }
}

module.exports = { SettingsTabProvider }
