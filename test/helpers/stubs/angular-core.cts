// Stand-in for @angular/core: records what the plugin registers.
const modules: unknown[] = []
const components: { cls: unknown, config: unknown }[] = []

function NgModule (config: unknown) {
    modules.push(config)
    return <T,>(cls: T): T => cls
}

function Component (config: unknown) {
    return <T,>(cls: T): T => { components.push({ cls, config }); return cls }
}

function Injectable (_config?: unknown) {
    return <T,>(cls: T): T => cls
}

module.exports = { NgModule, Component, Injectable, modules, components }
