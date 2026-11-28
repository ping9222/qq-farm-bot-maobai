'use strict';

const FRIEND_ONLINE_WINDOW_SECONDS = 5 * 60;
const GAME_MONTH_CARD_TYPE = 2001;

function toPositiveNumber(value) {
    const number = Number(value) || 0;
    return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

function getFriendStatus(friend, nowSec = Math.floor(Date.now() / 1000)) {
    const lastActiveEpoch = toPositiveNumber(friend && (
        friend.last_active_time
        || friend.lastActiveTime
        || friend.last_active_epoch
        || friend.lastActiveEpoch
    ));
    const monthCard = friend && (friend.month_card || friend.monthCard);
    const monthCardType = toPositiveNumber(monthCard && (
        monthCard.type
        || monthCard.card_type
        || monthCard.cardType
        || monthCard.goods_id
        || monthCard.goodsId
    ));

    if (!lastActiveEpoch) {
        return {
            lastActiveEpoch: null,
            lastActiveTime: null,
            idleSeconds: null,
            isOnline: null,
            onlineStatus: 'unknown',
            hasMonthCard: monthCardType === GAME_MONTH_CARD_TYPE,
            monthCardType: monthCardType || null,
        };
    }

    const currentEpoch = toPositiveNumber(nowSec) || Math.floor(Date.now() / 1000);
    const idleSeconds = Math.max(0, currentEpoch - lastActiveEpoch);
    const isOnline = idleSeconds <= FRIEND_ONLINE_WINDOW_SECONDS;
    return {
        lastActiveEpoch,
        lastActiveTime: new Date(lastActiveEpoch * 1000).toISOString(),
        idleSeconds,
        isOnline,
        onlineStatus: isOnline ? 'online' : 'offline',
        hasMonthCard: monthCardType === GAME_MONTH_CARD_TYPE,
        monthCardType: monthCardType || null,
    };
}

module.exports = {
    FRIEND_ONLINE_WINDOW_SECONDS,
    GAME_MONTH_CARD_TYPE,
    getFriendStatus,
};
