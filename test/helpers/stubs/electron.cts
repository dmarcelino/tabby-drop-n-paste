// Stand-in for electron. Tests assign a FakeClipboard to `clipboard`.
const electron: { clipboard: unknown } = { clipboard: null }

module.exports = electron
