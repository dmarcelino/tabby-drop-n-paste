// Stand-in for electron. Tests assign a FakeClipboard to `clipboard`, and may replace
// `webUtils.getPathForFile` (by default it returns a test File's `path`, '' when it has none).
const electron: { clipboard: unknown, webUtils?: { getPathForFile: (file: unknown) => string } } = {
    clipboard: null,
    webUtils: { getPathForFile: (file: unknown) => (file as { path?: string } | null)?.path || '' },
}

module.exports = electron
