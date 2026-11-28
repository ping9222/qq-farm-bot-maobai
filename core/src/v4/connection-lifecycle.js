"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// @ts-nocheck
const reconnect_policy_1 = require("../utils/reconnect-policy");
/** Typed state machine for socket generations and automatic reconnects. */
class ConnectionLifecycle {
    generation = 0;
    activeGeneration = 0;
    reconnectAttempts = 0;
    reconnectScheduled = false;
    autoReconnectBlocked = false;
    begin(codeChanged = false) {
        if (codeChanged)
            this.autoReconnectBlocked = false;
        this.activeGeneration = 0;
        this.activeGeneration = ++this.generation;
        return this.activeGeneration;
    }
    isCurrent(socket, currentSocket, generation) {
        return currentSocket === socket && this.activeGeneration === generation;
    }
    markOpen() {
        this.reconnectAttempts = 0;
        this.reconnectScheduled = false;
    }
    markClosed() {
        this.activeGeneration = 0;
    }
    markBlocked(blocked = true) {
        this.autoReconnectBlocked = blocked;
    }
    clearScheduled() {
        this.reconnectScheduled = false;
    }
    reserveReconnect() {
        if (this.reconnectScheduled || this.autoReconnectBlocked)
            return null;
        this.reconnectScheduled = true;
        this.reconnectAttempts += 1;
        const attempt = this.reconnectAttempts;
        return { attempt, delay: (0, reconnect_policy_1.nextReconnectDelay)(attempt) };
    }
    canReconnect(hasLoginCallback, hasSocket = false) {
        return !!hasLoginCallback && !this.autoReconnectBlocked && !this.reconnectScheduled && !hasSocket;
    }
    resetForManualReconnect() {
        this.reconnectScheduled = false;
        this.activeGeneration = 0;
    }
}
module.exports = { ConnectionLifecycle };
