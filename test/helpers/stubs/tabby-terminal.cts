// Stand-in for tabby-terminal: just enough of the two base classes the plugin extends.

class RecordingSubject {
    values: unknown[] = []
    next (value: unknown) { this.values.push(value) }
}

class TerminalDecorator {
    subscriptions: { tab: unknown, subscription: unknown }[] = []
    subscribeUntilDetached (tab: unknown, subscription: unknown) { this.subscriptions.push({ tab, subscription }) }
}

class SessionMiddleware {
    outputToSession = new RecordingSubject()
    outputToTerminal = new RecordingSubject()
    feedFromSession (data: unknown) { this.outputToTerminal.next(data) } // as Tabby's own
}

module.exports = { TerminalDecorator, SessionMiddleware }
