// Stand-in for @angular/core: records what the plugin registers.
const modules: unknown[] = []

function NgModule (config: unknown) {
    modules.push(config)
    return <T,>(cls: T): T => cls
}

module.exports = { NgModule, modules }
