const fs = require('fs')
const path = require('path')
const webpack = require('webpack')

// Provided by Tabby (or Node/Electron) at runtime. Bundling any of them would load a second copy
// of an Angular/Tabby singleton and break dependency injection. `commonjs` externals become plain
// require() calls that run when first used, so `electron` is still only loaded on paste.
const EXTERNAL_PATTERNS = [
    /^@angular\//,
    /^@ng-bootstrap\//,
    /^rxjs($|\/)/,
    /^tabby-/,
    /^electron$/,
    /^@electron\//,
]

// The folder of the package Node would load from here, wherever npm put it (hoisted by workspaces or
// not). Found by walking up from its entry point, because a package's `exports` may not expose its
// package.json; the name check skips the {"type": ...} package.json files inside dist/ folders.
function packageDir (name) {
    let dir = path.dirname(require.resolve(name, { paths: [__dirname] }))
    for (;;) {
        const file = path.join(dir, 'package.json')
        if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).name === name) { return dir }
        const up = path.dirname(dir)
        if (up === dir) { throw new Error(`${name}: package.json not found above ${require.resolve(name, { paths: [__dirname] })}`) }
        dir = up
    }
}

// Writes dist/THIRD-PARTY-LICENSES.txt with the licence text of every npm package bundled into
// dist/index.js (node-tar's BlueOak licence requires shipping it). Fails the build when a bundled
// package has no licence file, so the notice can never silently go missing.
class ThirdPartyLicensesPlugin {
    apply (compiler) {
        const { Compilation, sources } = compiler.webpack
        compiler.hooks.thisCompilation.tap('ThirdPartyLicenses', compilation => {
            compilation.hooks.processAssets.tap({ name: 'ThirdPartyLicenses', stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL }, () => {
                const dirs = new Set()
                const visit = m => {
                    if (m.modules) { m.modules.forEach(visit) } // concatenated modules
                    const match = /^(.*[\\/]node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+)[\\/]/.exec(m.resource || '')
                    if (match) { dirs.add(match[1]) }
                }
                for (const m of compilation.modules) { visit(m) }
                const sections = [...dirs].map(dir => {
                    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
                    const file = fs.readdirSync(dir).find(f => /^(licen[cs]e|copying)(\.|$)/i.test(f))
                    if (!file) { throw new Error(`${pkg.name}: bundled, but no licence file found in ${dir}`) }
                    const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository && pkg.repository.url
                    return [
                        '='.repeat(72),
                        `${pkg.name} ${pkg.version} (${pkg.license})`,
                        ...(repo ? [repo.replace(/^git\+/, '')] : []),
                        '-'.repeat(72),
                        fs.readFileSync(path.join(dir, file), 'utf8').trim(),
                        '',
                    ].join('\n')
                }).sort()
                const text = 'tabby-drop-n-paste bundles the following third-party packages into dist/index.js.\n\n' + sections.join('\n')
                compilation.emitAsset('THIRD-PARTY-LICENSES.txt', new sources.RawSource(text))
            })
        })
    }
}

module.exports = {
    target: 'node',
    entry: path.resolve(__dirname, 'src/index.ts'),
    context: __dirname,
    mode: 'production',
    optimization: {
        minimize: false,
    },
    devtool: 'source-map',
    output: {
        path: path.resolve(__dirname, 'dist'),
        filename: 'index.js',
        library: { type: 'umd' },
        globalObject: 'this',
        devtoolModuleFilenameTemplate: 'webpack-tabby-drop-n-paste:///[resource-path]',
    },
    resolve: {
        extensions: ['.ts', '.js'],
        alias: {
            // node-tar's package entry is a minified build; the plain ESM build keeps the bundle
            // readable. This is its core, without the sync commands and file system defaults that
            // `tar` adds: src/archive.ts passes what Pack needs.
            tar$: path.join(packageDir('tar'), 'dist/esm/index.js'),
        },
    },
    module: {
        rules: [
            {
                test: /\.ts$/,
                loader: 'ts-loader',
                options: { configFile: path.resolve(__dirname, 'tsconfig.json') },
            },
        ],
    },
    plugins: [
        new ThirdPartyLicensesPlugin(),
        // package.json is the only place the version is written; `npm version` then updates the plugin too.
        new webpack.DefinePlugin({ __PLUGIN_VERSION__: JSON.stringify(require('./package.json').version) }),
    ],
    externals: [
        ({ request }, callback) => {
            if (EXTERNAL_PATTERNS.some(p => p.test(request || ''))) {
                return callback(null, `commonjs ${request}`)
            }
            return callback()
        },
    ],
}
