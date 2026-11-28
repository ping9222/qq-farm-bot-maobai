'use strict';

class FarmLocationState {
    constructor(options = {}) {
        this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
        this.revision = 0;
        this.updatedAt = 0;
        this.kind = 'unknown';
        this.friendGid = 0;
        this.source = '';
    }

    setHome(source = 'leave') {
        return this._set('home', 0, source);
    }

    setFriend(gid, source = 'enter') {
        const friendGid = Number(gid) || 0;
        if (friendGid <= 0) return this.setUnknown(source);
        return this._set('friend', friendGid, source);
    }

    setUnknown(source = 'connection-reset') {
        return this._set('unknown', 0, source);
    }

    _set(kind, friendGid, source) {
        const nextGid = Number(friendGid) || 0;
        if (this.kind === kind && this.friendGid === nextGid) return this.snapshot();
        this.kind = kind;
        this.friendGid = nextGid;
        this.source = String(source || 'runtime');
        this.updatedAt = this.clock();
        this.revision++;
        return this.snapshot();
    }

    snapshot() {
        return {
            revision: this.revision,
            updatedAt: this.updatedAt,
            kind: this.kind,
            friendGid: this.friendGid,
            source: this.source,
        };
    }
}

const farmLocation = new FarmLocationState();

module.exports = { FarmLocationState, farmLocation };
