const path = require('path')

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
        devtoolModuleFilenameTemplate: 'webpack-tabby-paste-plus:///[resource-path]',
    },
    resolve: {
        extensions: ['.ts', '.js'],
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
    externals: [
        ({ request }, callback) => {
            if (EXTERNAL_PATTERNS.some(p => p.test(request || ''))) {
                return callback(null, `commonjs ${request}`)
            }
            return callback()
        },
    ],
}
