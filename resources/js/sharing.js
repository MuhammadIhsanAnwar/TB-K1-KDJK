import { createClient } from '@ably/pubsub-device';
import QRCode from 'qrcode';

const LOCAL_USER_KEY = 'sharing-user-v1';
const LOCAL_ROOMS_KEY = 'sharing-rooms-v1';
const THEME_KEY = 'sharing-theme-v1';
const ROOM_CONNECTION_HISTORY_KEY_PREFIX = 'sharing-room-connections-v1';
const UNREAD_COUNTS_KEY_PREFIX = 'sharing-unread-counts-v1';
const PRIVATE_CHAT_HISTORY_KEY_PREFIX = 'sharing-private-history-v1';
const LAST_PRIVATE_CHAT_KEY = 'sharing-private-last-user-v1';
const PRIVATE_CONNECTION_HISTORY_KEY_PREFIX = 'sharing-private-connections-v1';
const MAX_PRIVATE_HISTORY_MESSAGES = 100;
const MAX_PRIVATE_HISTORY_STORAGE_CHARS = 250_000;
const PRIVATE_RECONNECT_GRACE_MS = 2 * 60 * 1000;
const PRIVATE_HISTORY_RETENTION_MS = 5 * 60 * 1000;
const ROOM_HISTORY_RETENTION_MS = 5 * 60 * 1000;
const RECENT_ROOM_HISTORY_RETENTION_MS = 5 * 60 * 1000;
const PRIVATE_CONNECTION_HEARTBEAT_MS = 30 * 1000;
let localStorageAvailable = true;

function loadOrCreateLocalUser() {
    try {
        const saved = JSON.parse(window.localStorage.getItem(LOCAL_USER_KEY) ?? 'null');
        if (
            saved
            && /^[0-9a-f-]{36}$/i.test(saved.id)
            && typeof saved.name === 'string'
            && saved.name.length > 0
        ) return saved;
    } catch {
        localStorageAvailable = false;
    }

    const user = {
        id: crypto.randomUUID(),
        name: `Tamu-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
    };
    try {
        window.localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(user));
    } catch {
        localStorageAvailable = false;
    }
    return user;
}

function normalizeUsername(value) {
    return value.trim().replace(/\s+/g, ' ');
}

function isValidUsername(name) {
    return typeof name === 'string'
        && name.length >= 3
        && name.length <= 20
        && normalizeUsername(name) === name
        && !/[\u0000-\u001F\u007F]/.test(name);
}

function saveUsername(value) {
    const name = normalizeUsername(value);

    if (!name) {
        throw new Error('Username tidak boleh kosong.');
    }

    if (name.length < 3 || name.length > 20) {
        throw new Error('Username harus terdiri dari 3 sampai 20 karakter.');
    }

    if (/[\u0000-\u001F\u007F]/.test(name)) {
        throw new Error('Username mengandung karakter yang tidak valid.');
    }

    const updatedUser = {
        ...state.user,
        name,
    };

    try {
        window.localStorage.setItem(LOCAL_USER_KEY, JSON.stringify(updatedUser));
    } catch {
        localStorageAvailable = false;
        throw new Error('Username tidak dapat disimpan di browser.');
    }

    state.user.name = name;
    el('#top-user').textContent = name;

    return name;
}

const state = {
    user: loadOrCreateLocalUser(),
    room: null,
    ably: null,
    channel: null,
    unreadCounts: {
        room: new Map(),
        private: new Map(),
    },
    roomHistoryTimers: new Map(),
    onlineUsers: new Map(),
    roomConnectionHistory: new Map(),
    roomHistoryExpiryTimers: new Map(),
    messages: new Set(),
    messageHistory: [],
    pendingChatMessage: null,
    chatMessageSending: false,
    transfers: new Map(),
    transferProgress: new Map(),
    files: new Map(),
    peers: new Map(),
    pendingCandidates: new Map(),
    chatPeers: new Map(),
    chatCandidates: new Map(),
    blockedNetworkPeers: new Set(),
    networkFingerprint: null,
    publicIp: null,
    presenceEntered: false,
    selectedFile: null,
    transferSubmitting: false,
    pendingTransferRequest: null,
    privateAbly: null,
    privateChannel: null,
    privateNetworkFingerprint: null,
    privateOnlineUsers: new Map(),
    privateChatPeers: new Map(),
    privateChatCandidates: new Map(),
    pendingPrivateRequests: new Map(),
    approvedPrivateUsers: new Set(),
    selectedPrivateUser: null,
    privateApprovalTimers: new Map(),
    privateHistoryExpiryTimers: new Map(),
    privateConnectionHeartbeatTimer: null,
    privateMessageHistory: [],
    privateHistoryByUser: new Map(),
    privateConnectionHistory: new Map(),
    privateMessages: new Set(),
    privateSelectedFile: null,
    privateFileTransfers: new Map(),
    voiceRecorder: null,
    voiceNoteUrls: new Map(),
    chatImageUrls: new Map(),
    incomingVoiceNotes: new Map(),
    call: null,
};

const el = (selector) => document.querySelector(selector);
const MAX_FILE_SIZE = 100 * 1024 * 1024;
const CHUNK_SIZE = 16 * 1024;
const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];

function unreadCountsKey() {
    return `${UNREAD_COUNTS_KEY_PREFIX}:${state.user.id}`;
}

function persistUnreadCounts() {
    try {
        window.localStorage.setItem(
            unreadCountsKey(),
            JSON.stringify({
                room: Object.fromEntries(state.unreadCounts.room),
                private: Object.fromEntries(state.unreadCounts.private),
            }),
        );
    } catch (error) {
        console.error('Gagal menyimpan jumlah pesan belum dibaca.', error);
        showToast('Jumlah pesan belum dibaca tidak dapat disimpan di browser.', true);
    }
}

function loadUnreadCounts() {
    let saved;
    try {
        saved = JSON.parse(window.localStorage.getItem(unreadCountsKey()) ?? 'null');
    } catch (error) {
        console.error('Gagal membaca jumlah pesan belum dibaca.', error);
        showToast('Jumlah pesan belum dibaca tidak dapat dibaca dari browser.', true);
        return;
    }

    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return;

    let changed = false;
    for (const [type, idPattern] of [
        ['room', /^[A-Z0-9]{12}$/],
        ['private', /^[0-9a-f-]{36}$/i],
    ]) {
        const counts = saved[type];
        if (!counts || typeof counts !== 'object' || Array.isArray(counts)) continue;

        for (const [id, count] of Object.entries(counts)) {
            if (!idPattern.test(id) || !Number.isSafeInteger(count) || count < 1 || count > 10000) {
                changed = true;
                continue;
            }
            state.unreadCounts[type].set(id, count);
        }
    }

    if (changed) persistUnreadCounts();
}

function updateUnreadSidebar(type) {
    if (type === 'room') {
        renderRecentRooms(readRecentRooms());
        return;
    }

    renderPrivateOnlineUsers();
    renderPrivateConnectionHistory();
}

function incrementUnreadCount(type, id) {
    id = String(id);
    const counts = state.unreadCounts[type];
    if (!counts || !id) return;

    counts.set(id, Math.min(10000, (counts.get(id) ?? 0) + 1));
    persistUnreadCounts();
    updateUnreadSidebar(type);
}

function clearUnreadCount(type, id) {
    id = String(id);
    const counts = state.unreadCounts[type];
    if (!counts?.delete(id)) return;

    persistUnreadCounts();
    updateUnreadSidebar(type);
}

function unreadCount(type, id) {
    return state.unreadCounts[type]?.get(String(id)) ?? 0;
}

function appendUnreadBadge(parent, type, id) {
    const count = unreadCount(type, id);
    if (!count) return;

    const badge = document.createElement('span');
    badge.className = 'unread-badge';
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.setAttribute('aria-label', `${count} pesan belum dibaca`);
    parent.append(badge);
}

function isConversationVisible(type, id) {
    if (document.hidden) return false;
    if (type === 'room') {
        return state.room?.id === String(id)
            && el('#private-chat-panel').hidden
            && !el('#active-room').hidden;
    }

    return state.selectedPrivateUser?.id === String(id)
        && !el('#private-chat-panel').hidden;
}

function countIncomingMessage(type, id) {
    if (id == null) return;
    if (isConversationVisible(type, id)) {
        clearUnreadCount(type, id);
    } else {
        incrementUnreadCount(type, id);
    }
}

function clearVisibleConversationUnread() {
    if (document.hidden) return;
    if (!el('#private-chat-panel').hidden && state.selectedPrivateUser) {
        clearUnreadCount('private', state.selectedPrivateUser.id);
    } else if (state.room && !el('#active-room').hidden) {
        clearUnreadCount('room', state.room.id);
    }
}
// ID pengguna tetap sama setelah refresh, jadi tiap pemuatan halaman butuh ID sesi
// sendiri agar lawan bicara tahu koneksi dan riwayat lama sudah tidak berlaku.
const PRIVATE_SESSION_ID = crypto.randomUUID();
const LEGACY_PRIVATE_HISTORY_PREFIX = 'sharing-private-chat:';
const MAX_VOICE_NOTE_SECONDS = 120;
const MIN_VOICE_NOTE_SECONDS = 1;
const MAX_VOICE_NOTE_SIZE = 3 * 1024 * 1024;
const VOICE_NOTE_CHUNK_SIZE = 12 * 1024;
const VOICE_NOTE_MIME_TYPES = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
];
const CALL_RING_TIMEOUT = 30 * 1000;
const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7Z" fill="currentColor" stroke="none"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" stroke="none"/></svg>';
let toastTimer;
let roomQrCameraStream = null;
let roomQrAnimationFrame = null;
let roomQrLastScanAt = 0;
let roomQrCanvas = null;
let roomQrCanvasContext = null;
let roomQrDecoder = null;
let roomQrDecoderPromise = null;
let voiceRecorderStarting = false;
let activeVoiceAudio = null;
let ringtone = null;
let inviteCode = new URL(window.location.href).searchParams.get('room');
let inviteProof = new URL(window.location.href).searchParams.get('proof');
let inviteRoomName = new URL(window.location.href).searchParams.get('room_name');

async function api(url, options = {}) {
    const headers = new Headers(options.headers ?? {});
    headers.set('Accept', 'application/json');

    let body = options.body;
    if (body !== undefined && !(body instanceof FormData) && typeof body !== 'string') {
        headers.set('Content-Type', 'application/json');
        body = JSON.stringify(body);
    }

    const response = await fetch(url, {
        ...options,
        body,
        headers,
        credentials: 'omit',
    });

    if (response.status === 204) {
        return null;
    }

    const contentType = response.headers.get('content-type') ?? '';
    const payload = contentType.includes('application/json') ? await response.json() : null;

    if (!response.ok) {
        const validationMessage = payload?.errors
            ? Object.values(payload.errors).flat()[0]
            : null;
        const error = new Error(validationMessage || payload?.message || `Permintaan gagal (${response.status}).`);
        error.payload = payload;
        error.status = response.status;
        throw error;
    }

    return payload;
}

async function loadPublicIp() {
    try {
        const network = await api('/api/network');

        if (
            typeof network.client_ip !== 'string'
            || typeof network.network_fingerprint !== 'string'
            || network.network_fingerprint.length !== 64
        ) {
            throw new Error('Identitas jaringan tidak valid.');
        }

        state.publicIp = network.client_ip;
        el('#public-ip').textContent = `IP publik kamu: ${state.publicIp}`;

        await connectPrivateNetwork(network.network_fingerprint);
    } catch (error) {
        el('#public-ip').textContent = 'IP publik belum dapat diperiksa.';
        el('#private-online-users').textContent =
            'Pengguna satu jaringan belum dapat dimuat.';
        console.error('Koneksi chat pribadi gagal:', error);
    }
}
async function connectPrivateNetwork(fingerprint) {
    if (
        state.privateChannel
        && state.privateNetworkFingerprint === fingerprint
    ) return;

    for (const user of state.privateOnlineUsers.values()) {
        markPrivateConnectionOffline(user.id, user.name);
    }

    for (const [userId, peer] of state.privateChatPeers) {
        markPrivateConnectionOffline(userId, peer.user.name);
    }

    for (const userId of [...state.privateChatPeers.keys()]) {
        resetPrivateSession(userId, 'Jaringan berubah. Panggilan berakhir.');
    }

    state.privateAbly?.close();

    state.privateAbly = null;
    state.privateChannel = null;
    state.privateNetworkFingerprint = fingerprint;
    state.privateOnlineUsers.clear();

    renderPrivateOnlineUsers();

    const tokenUrl = new URL(
        '/api/network/ably-token',
        window.location.origin,
    );

    tokenUrl.searchParams.set('client_id', state.user.id);

    const client = createClient({
        authUrl: tokenUrl.toString(),
        authMethod: 'GET',
        autoConnect: true,
    });

    const channel = client.channels.get(`p2p:network:${fingerprint}`);

    state.privateAbly = client;
    state.privateChannel = channel;

    await channel.attach();

    await Promise.all([
        channel.subscribe('signal', (message) => {
            void handlePrivateSignal(message);
        }),
        channel.presence.subscribe((member) => {
            handlePrivatePresence(member);
        }),
    ]);

    const members = await channel.presence.get();

    for (const member of members) {
        handlePrivatePresence(member);
    }

    await channel.presence.enter({
        name: state.user.name,
        session: PRIVATE_SESSION_ID,
    });

    const updatedMembers = await channel.presence.get();

    for (const member of updatedMembers) {
        handlePrivatePresence(member);
    }
}

function handlePrivatePresence(member) {
    if (!member?.clientId) return;

    const identity = parseRoomClientId(member.clientId);
    if (!identity) return;

    const userId = identity.userId;

    if (userId === String(state.user.id)) return;

    const known = state.privateOnlineUsers.get(userId);
    const memberSession = typeof member.data?.session === 'string'
        ? member.data.session
        : null;

    if (member.action === 'leave' || member.action === 'absent') {
        if (
            known?.session
            && memberSession !== known.session
        ) return;

        markPrivateConnectionOffline(userId, known?.name);
        if (state.selectedPrivateUser?.id === userId) {
            el('#private-chat-status').textContent =
                'Koneksi terputus. Chat akan tersambung otomatis jika kembali dalam 2 menit.';
        }

        const removeUser = () => {
            const current = state.privateOnlineUsers.get(userId);
            if (!current || (current.session && memberSession !== current.session)) return;

            state.privateOnlineUsers.delete(userId);
            resetPrivateSession(
                userId,
                `${current.name} terputus. Panggilan berakhir.`,
            );

            if (state.selectedPrivateUser?.id === userId) {
                const history = state.privateConnectionHistory.get(userId);
                el('#private-chat-status').textContent = history?.everConnected
                    ? history.approved
                        ? `${current.name} offline. Chat otomatis tersambung jika kembali dalam 2 menit.`
                        : `${current.name} offline. Persetujuan diperlukan untuk menyambung kembali.`
                    : `${current.name} offline. Belum pernah terhubung ke chat pribadi.`;
            }

            renderPrivateOnlineUsers();
        };

        removeUser();

        return;
    }

    if (identity.fingerprint !== state.privateNetworkFingerprint) {
        markPrivateConnectionOffline(userId, known?.name ?? member.data?.name);
        state.privateOnlineUsers.delete(userId);
        resetPrivateSession(userId, 'Pengguna terputus. Panggilan berakhir.');
        if (state.selectedPrivateUser?.id === userId) {
            el('#private-chat-status').textContent =
                'Pengguna tidak tersedia. Riwayat chat tetap tersimpan.';
        }
    } else {
        if (known?.session && memberSession && memberSession !== known.session) {
            markPrivateConnectionOffline(userId, known.name);
            resetPrivateSession(
                userId,
                `${known.name} memuat ulang halaman. Panggilan berakhir.`,
            );

            if (state.selectedPrivateUser?.id === userId) {
                el('#private-chat-status').textContent =
                    'Pengguna memuat ulang halaman. Pilih lagi untuk meminta koneksi baru.';
            }
        }

        const onlineUser = {
            id: userId,
            name: member.data?.name || `Pengguna ${userId}`,
            ipAddress: identity.ipAddress,
            session: memberSession ?? known?.session ?? null,
        };
        state.privateOnlineUsers.set(userId, onlineUser);
        const peer = state.privateChatPeers.get(userId);
        if (peer) peer.user = onlineUser;
        const reconnectStatus = restorePrivateConnection(onlineUser);
        if (isValidUsername(member.data?.name)) {
            updatePrivateMessageAuthor(userId, userId, onlineUser.name);
        }

        if (state.selectedPrivateUser?.id === userId) {
            state.selectedPrivateUser = onlineUser;
            el('#private-chat-title').textContent = onlineUser.name;
            if (reconnectStatus === 'reconnected') {
                el('#private-chat-status').textContent =
                    'Koneksi dipulihkan otomatis. Menghubungkan kembali...';
            } else if (reconnectStatus === 'approval-required') {
                el('#private-chat-status').textContent =
                    'Waktu sambung ulang habis. Pilih pengguna untuk meminta persetujuan lagi.';
            } else if (!known) {
                el('#private-chat-status').textContent =
                    'Pengguna kembali online. Pilih namanya untuk terhubung kembali.';
            }
        }
    }

    renderPrivateOnlineUsers();
}

function roomConnectionHistoryKey(roomId = state.room?.id) {
    return `${ROOM_CONNECTION_HISTORY_KEY_PREFIX}:${state.user.id}:${roomId}`;
}

function loadRoomConnectionHistory(roomId) {
    clearRoomConnectionHistoryState();
    let records;

    try {
        records = JSON.parse(
            window.localStorage.getItem(roomConnectionHistoryKey(roomId)) ?? '[]',
        );
    } catch (error) {
        console.error('Gagal membaca riwayat koneksi room.', error);
        showToast('Riwayat koneksi room tidak dapat dibaca dari browser.', true);
        renderRoomConnectionHistory();
        return;
    }

    if (!Array.isArray(records)) {
        renderRoomConnectionHistory();
        return;
    }

    let changed = false;
    const now = Date.now();

    for (const record of records) {
        if (
            !record
            || typeof record.id !== 'string'
            || !/^[0-9a-f-]{36}$/i.test(record.id)
            || record.id === String(state.user.id)
            || typeof record.name !== 'string'
            || !Number.isFinite(record.disconnectedAt)
            || record.disconnectedAt > now
        ) {
            changed = true;
            continue;
        }

        if (now - record.disconnectedAt >= ROOM_HISTORY_RETENTION_MS) {
            changed = true;
            continue;
        }

        state.roomConnectionHistory.set(record.id, {
            id: record.id,
            name: record.name.slice(0, 40),
            disconnectedAt: record.disconnectedAt,
            session: typeof record.session === 'string' ? record.session : null,
        });
        scheduleRoomConnectionExpiry(record.id);
    }

    if (changed) persistRoomConnectionHistory();
    renderRoomConnectionHistory();
}

function persistRoomConnectionHistory() {
    if (!state.room) return;

    try {
        window.localStorage.setItem(
            roomConnectionHistoryKey(),
            JSON.stringify([...state.roomConnectionHistory.values()]),
        );
    } catch (error) {
        console.error('Gagal menyimpan riwayat koneksi room.', error);
        showToast('Riwayat koneksi room tidak dapat disimpan di browser.', true);
    }
}

function roomConnectionHistorySignalId() {
    return `room-history:${state.room?.id ?? ''}`;
}

async function publishRoomConnectionHistory(action, details = {}) {
    if (!state.channel || !state.room) return;

    try {
        await state.channel.publish('signal', {
            transfer_id: roomConnectionHistorySignalId(),
            to: '*',
            type: 'room-history-sync',
            payload: {
                roomId: state.room.id,
                action,
                ...details,
            },
        });
    } catch (error) {
        console.error('Gagal menyinkronkan riwayat koneksi room.', error);
        showToast('Riwayat koneksi room tidak dapat disinkronkan.', true);
    }
}

function mergeRoomConnectionHistoryRecord(record) {
    if (
        !record
        || typeof record.id !== 'string'
        || !/^[0-9a-f-]{36}$/i.test(record.id)
        || typeof record.name !== 'string'
        || (record.session != null && typeof record.session !== 'string')
        || !Number.isFinite(record.disconnectedAt)
        || record.id === String(state.user.id)
        || Date.now() - record.disconnectedAt >= ROOM_HISTORY_RETENTION_MS
        || record.disconnectedAt > Date.now()
    ) return false;

    const online = state.onlineUsers.get(record.id);
    if (online && (!record.session || !online.session || record.session !== online.session)) return false;
    if (online) {
        state.onlineUsers.delete(record.id);
        state.blockedNetworkPeers.delete(record.id);
        closeChatPeer(record.id);
        renderOnlineUsers();
    }

    const existing = state.roomConnectionHistory.get(record.id);
    const disconnectedAt = existing
        ? Math.min(existing.disconnectedAt, record.disconnectedAt)
        : record.disconnectedAt;
    const name = record.name.slice(0, 40);
    const session = record.session ?? existing?.session ?? null;
    if (
        existing?.disconnectedAt === disconnectedAt
        && existing.name === name
        && existing.session === session
    ) return false;

    state.roomConnectionHistory.set(record.id, {
        id: record.id,
        name,
        disconnectedAt,
        session,
    });
    scheduleRoomConnectionExpiry(record.id);
    return true;
}

function handleRoomConnectionHistorySignal(from, signal) {
    const payload = signal.payload;
    if (
        from === String(state.user.id)
        || signal.transfer_id !== roomConnectionHistorySignalId()
        || payload?.roomId !== state.room?.id
    ) return;

    let changed = false;
    if (payload.action === 'offline') {
        changed = mergeRoomConnectionHistoryRecord(payload.record);
    } else if (payload.action === 'online') {
        const userId = String(payload.userId ?? '');
        if (state.roomConnectionHistory.has(userId)) {
            forgetRoomConnectionHistory(userId);
            return;
        }
    } else if (payload.action === 'snapshot' && Array.isArray(payload.entries)) {
        for (const record of payload.entries) {
            changed = mergeRoomConnectionHistoryRecord(record) || changed;
        }
    }

    if (changed) {
        persistRoomConnectionHistory();
        renderRoomConnectionHistory();
    }
}

function clearRoomConnectionHistoryState() {
    for (const timer of state.roomHistoryExpiryTimers.values()) {
        window.clearTimeout(timer);
    }

    state.roomHistoryExpiryTimers.clear();
    state.roomConnectionHistory.clear();
}

function scheduleRoomConnectionExpiry(userId) {
    userId = String(userId);
    const existingTimer = state.roomHistoryExpiryTimers.get(userId);
    if (existingTimer !== undefined) window.clearTimeout(existingTimer);

    const record = state.roomConnectionHistory.get(userId);
    if (!record) {
        state.roomHistoryExpiryTimers.delete(userId);
        return;
    }

    const elapsed = Date.now() - record.disconnectedAt;
    const roomId = state.room?.id;
    state.roomHistoryExpiryTimers.set(userId, window.setTimeout(
        () => expireRoomConnectionHistory(userId, roomId),
        Math.max(0, ROOM_HISTORY_RETENTION_MS - elapsed),
    ));
}

function rememberRoomConnectionOffline(user, disconnectedAt = Date.now()) {
    const userId = String(user.id);
    if (userId === String(state.user.id)) return;

    const existing = state.roomConnectionHistory.get(userId);
    const record = {
        id: userId,
        name: user.name,
        disconnectedAt: existing?.disconnectedAt ?? disconnectedAt,
        session: user.session ?? existing?.session ?? null,
    };
    state.roomConnectionHistory.set(userId, record);
    scheduleRoomConnectionExpiry(userId);
    persistRoomConnectionHistory();
    renderRoomConnectionHistory();
    if (!existing) void publishRoomConnectionHistory('offline', { record });
}

function forgetRoomConnectionHistory(userId) {
    userId = String(userId);
    const timer = state.roomHistoryExpiryTimers.get(userId);
    if (timer !== undefined) window.clearTimeout(timer);
    state.roomHistoryExpiryTimers.delete(userId);

    if (!state.roomConnectionHistory.delete(userId)) return;

    persistRoomConnectionHistory();
    renderRoomConnectionHistory();
}

function expireRoomConnectionHistory(userId, roomId = state.room?.id) {
    userId = String(userId);
    if (state.room?.id !== roomId) return;

    const record = state.roomConnectionHistory.get(userId);
    if (!record) return;

    const elapsed = Date.now() - record.disconnectedAt;
    if (elapsed < ROOM_HISTORY_RETENTION_MS) {
        scheduleRoomConnectionExpiry(userId);
        return;
    }

    state.roomHistoryExpiryTimers.delete(userId);
    state.roomConnectionHistory.delete(userId);
    persistRoomConnectionHistory();
    renderRoomConnectionHistory();
}

function expireOverdueRoomConnectionHistory() {
    for (const userId of [...state.roomConnectionHistory.keys()]) {
        const record = state.roomConnectionHistory.get(userId);
        if (
            record
            && Date.now() - record.disconnectedAt >= ROOM_HISTORY_RETENTION_MS
        ) {
            expireRoomConnectionHistory(userId);
        }
    }
}

function privateConnectionHistoryKey() {
    return `${PRIVATE_CONNECTION_HISTORY_KEY_PREFIX}:${state.user.id}`;
}

function persistPrivateConnectionHistory() {
    try {
        window.localStorage.setItem(
            privateConnectionHistoryKey(),
            JSON.stringify([...state.privateConnectionHistory.values()]),
        );
    } catch (error) {
        console.error('Gagal menyimpan riwayat koneksi pribadi.', error);
        showToast('Riwayat koneksi pribadi tidak dapat disimpan di browser.', true);
    }
}

function loadPrivateConnectionHistory() {
    let records;

    try {
        records = JSON.parse(
            window.localStorage.getItem(privateConnectionHistoryKey()) ?? '[]',
        );
    } catch (error) {
        console.error('Gagal membaca riwayat koneksi pribadi.', error);
        showToast('Riwayat koneksi pribadi tidak dapat dibaca dari browser.', true);
        return;
    }

    if (!Array.isArray(records)) return;

    const now = Date.now();
    let changed = false;

    for (const saved of records) {
        if (
            !saved
            || !/^[0-9a-f-]{36}$/i.test(saved.id)
            || typeof saved.name !== 'string'
            || !Number.isFinite(saved.lastConnectedAt)
            || typeof saved.approved !== 'boolean'
        ) continue;

        const disconnectedAt = Number.isFinite(saved.disconnectedAt)
            ? saved.disconnectedAt
            : saved.lastConnectedAt;
        const elapsed = now - disconnectedAt;

        if (elapsed >= PRIVATE_HISTORY_RETENTION_MS) {
            deletePrivateConversationHistory(saved.id);
            forgetLastPrivateUser(saved.id);
            changed = true;
            continue;
        }

        const record = {
            id: saved.id,
            name: saved.name.slice(0, 40),
            approved: saved.approved && elapsed < PRIVATE_RECONNECT_GRACE_MS,
            everConnected: saved.everConnected !== false,
            disconnectedAt,
            lastConnectedAt: saved.lastConnectedAt,
        };
        if (record.approved) {
            state.approvedPrivateUsers.add(record.id);
        } else if (saved.approved) {
            changed = true;
        }

        state.privateConnectionHistory.set(record.id, record);
        schedulePrivateConnectionTimers(record.id);
    }

    if (changed) persistPrivateConnectionHistory();
    renderPrivateConnectionHistory();
}

function cancelPrivateConnectionTimers(userId) {
    userId = String(userId);

    for (const timers of [state.privateApprovalTimers, state.privateHistoryExpiryTimers]) {
        const timer = timers.get(userId);
        if (timer !== undefined) window.clearTimeout(timer);
        timers.delete(userId);
    }
}

function schedulePrivateConnectionTimers(userId) {
    userId = String(userId);
    cancelPrivateConnectionTimers(userId);

    const record = state.privateConnectionHistory.get(userId);
    if (!record || record.disconnectedAt === null) return;

    const elapsed = Date.now() - record.disconnectedAt;

    if (record.approved) {
        state.privateApprovalTimers.set(userId, window.setTimeout(
            () => expirePrivateConnectionApproval(userId),
            Math.max(0, PRIVATE_RECONNECT_GRACE_MS - elapsed),
        ));
    }

    state.privateHistoryExpiryTimers.set(userId, window.setTimeout(
        () => expirePrivateConnectionHistory(userId),
        Math.max(0, PRIVATE_HISTORY_RETENTION_MS - elapsed),
    ));
}

function rememberPrivateConnection(user, approved) {
    const userId = String(user.id);
    const now = Date.now();
    const existing = state.privateConnectionHistory.get(userId);
    const record = {
        id: userId,
        name: user.name,
        approved,
        everConnected: existing?.everConnected === true,
        disconnectedAt: null,
        lastConnectedAt: now,
    };

    state.privateConnectionHistory.set(userId, record);
    if (approved) state.approvedPrivateUsers.add(userId);
    cancelPrivateConnectionTimers(userId);
    persistPrivateConnectionHistory();
    renderPrivateConnectionHistory();
}

function markPrivateConnectionOnline(userId, name) {
    userId = String(userId);
    const record = state.privateConnectionHistory.get(userId);
    if (!record) return;

    record.name = name;
    record.approved = state.approvedPrivateUsers.has(userId);
    record.everConnected = true;
    record.disconnectedAt = null;
    record.lastConnectedAt = Date.now();
    cancelPrivateConnectionTimers(userId);
    persistPrivateConnectionHistory();
    renderPrivateConnectionHistory();
}

function markPrivateConnectionOffline(userId, name) {
    userId = String(userId);
    let record = state.privateConnectionHistory.get(userId);

    if (!record && !state.approvedPrivateUsers.has(userId)) return;

    if (!record) {
        record = {
            id: userId,
            name: name || `Pengguna ${userId}`,
            approved: true,
            everConnected: false,
            disconnectedAt: null,
            lastConnectedAt: Date.now(),
        };
        state.privateConnectionHistory.set(userId, record);
    }

    if (name) record.name = name;
    record.approved = record.approved || state.approvedPrivateUsers.has(userId);
    if (record.disconnectedAt === null) record.disconnectedAt = Date.now();
    persistPrivateConnectionHistory();
    schedulePrivateConnectionTimers(userId);
    renderPrivateConnectionHistory();
}

function restorePrivateConnection(user) {
    const userId = String(user.id);
    const record = state.privateConnectionHistory.get(userId);
    if (!record || record.disconnectedAt === null) return null;

    const elapsed = Date.now() - record.disconnectedAt;
    if (elapsed >= PRIVATE_HISTORY_RETENTION_MS) {
        expirePrivateConnectionHistory(userId);
        return 'expired';
    }

    cancelPrivateConnectionTimers(userId);

    const reconnectApproved =
        record.approved && elapsed < PRIVATE_RECONNECT_GRACE_MS;
    record.name = user.name;
    record.approved = reconnectApproved;
    record.disconnectedAt = null;
    record.lastConnectedAt = Date.now();

    if (reconnectApproved) {
        state.approvedPrivateUsers.add(userId);
    } else {
        state.approvedPrivateUsers.delete(userId);
    }

    persistPrivateConnectionHistory();
    renderPrivateConnectionHistory();

    const existingPeer = state.privateChatPeers.get(userId);
    if (reconnectApproved && existingPeer?.channel?.readyState !== 'open') {
        closePrivateChatPeer(userId);
    }

    if (
        reconnectApproved
        && String(state.user.id) < userId
        && state.privateChatPeers.get(userId)?.channel?.readyState !== 'open'
    ) {
        void startPrivateChatOffer(user);
    }

    return reconnectApproved ? 'reconnected' : 'approval-required';
}

function expirePrivateConnectionApproval(userId) {
    userId = String(userId);
    const record = state.privateConnectionHistory.get(userId);
    if (!record || !record.approved || record.disconnectedAt === null) return;

    if (Date.now() - record.disconnectedAt < PRIVATE_RECONNECT_GRACE_MS) {
        schedulePrivateConnectionTimers(userId);
        return;
    }

    state.privateApprovalTimers.delete(userId);
    record.approved = false;
    state.approvedPrivateUsers.delete(userId);
    resetPrivateSession(
        userId,
        'Persetujuan koneksi berakhir. Panggilan berakhir.',
        true,
    );
    persistPrivateConnectionHistory();

    if (state.selectedPrivateUser?.id === userId) {
        el('#private-chat-status').textContent =
            'Koneksi terputus lebih dari 2 menit. Persetujuan diperlukan untuk menyambung kembali.';
        updatePrivateComposer();
    }

    renderPrivateConnectionHistory();
}

function expirePrivateConnectionHistory(userId) {
    userId = String(userId);
    const record = state.privateConnectionHistory.get(userId);
    if (!record || record.disconnectedAt === null) return;

    if (Date.now() - record.disconnectedAt < PRIVATE_HISTORY_RETENTION_MS) {
        schedulePrivateConnectionTimers(userId);
        return;
    }

    cancelPrivateConnectionTimers(userId);
    clearUnreadCount('private', userId);
    state.privateConnectionHistory.delete(userId);
    state.approvedPrivateUsers.delete(userId);
    resetPrivateSession(
        userId,
        'Riwayat chat kedaluwarsa. Panggilan berakhir.',
        true,
    );
    deletePrivateConversationHistory(userId);
    forgetLastPrivateUser(userId);

    if (state.selectedPrivateUser?.id === userId) {
        state.selectedPrivateUser = null;
        state.privateMessageHistory = [];
        state.privateMessages.clear();
        restorePreviousChatView();
    }

    persistPrivateConnectionHistory();
    renderPrivateConnectionHistory();
}

function deletePrivateConversationHistory(userId) {
    userId = String(userId);
    const messages = state.privateHistoryByUser.get(userId) ?? [];
    for (const message of messages) {
        const messageId = String(message.id);
        for (const urls of [state.voiceNoteUrls, state.chatImageUrls]) {
            const url = urls.get(messageId);
            if (!url) continue;
            URL.revokeObjectURL(url);
            urls.delete(messageId);
        }
    }
    state.privateHistoryByUser.delete(userId);

    try {
        window.localStorage.removeItem(privateChatHistoryKey(userId));
        return true;
    } catch (error) {
        console.error('Gagal menghapus riwayat chat pribadi.', error);
        showToast('Riwayat chat pribadi tidak dapat dihapus dari browser.', true);
        return false;
    }
}

function markPrivateConnectionsOffline() {
    const now = Date.now();
    let changed = false;

    for (const record of state.privateConnectionHistory.values()) {
        if (!record.approved || record.disconnectedAt !== null) continue;
        record.disconnectedAt = now;
        schedulePrivateConnectionTimers(record.id);
        changed = true;
    }

    if (changed) persistPrivateConnectionHistory();
}

function refreshPrivateConnectionHeartbeat() {
    const now = Date.now();
    let changed = false;

    for (const [userId, peer] of state.privateChatPeers) {
        if (
            !state.approvedPrivateUsers.has(userId)
            || peer.channel?.readyState !== 'open'
            || peer.pc.connectionState !== 'connected'
        ) continue;

        const record = state.privateConnectionHistory.get(userId);
        if (!record) continue;

        record.name = peer.user.name;
        record.disconnectedAt = null;
        record.lastConnectedAt = now;
        cancelPrivateConnectionTimers(userId);
        changed = true;
    }

    if (changed) persistPrivateConnectionHistory();

    for (const [userId, record] of state.privateConnectionHistory) {
        if (record.disconnectedAt === null) continue;

        const elapsed = now - record.disconnectedAt;
        if (elapsed >= PRIVATE_HISTORY_RETENTION_MS) {
            expirePrivateConnectionHistory(userId);
        } else if (record.approved && elapsed >= PRIVATE_RECONNECT_GRACE_MS) {
            expirePrivateConnectionApproval(userId);
        }
    }
}

function resetPrivateSession(userId, callEndedMessage, clearApproval = false) {
    userId = String(userId);

    closePrivateChatPeer(userId, clearApproval);

    for (const [transferId, transfer] of state.privateFileTransfers) {
        if (transfer.senderId !== userId && transfer.receiverId !== userId) continue;

        if (transfer.downloadUrl) URL.revokeObjectURL(transfer.downloadUrl);
        state.privateFileTransfers.delete(transferId);
    }

    if (state.selectedPrivateUser?.id === userId) {
        renderPrivateFileTransfers();
    }

    if (state.call?.peerId === userId) {
        endCall(callEndedMessage, false);
    }

    if (state.voiceRecorder?.targetUserId === userId) {
        void finishVoiceRecording(false);
    }
}

function applyPrivateConversationEnded(userId, statusMessage) {
    userId = String(userId);
    clearUnreadCount('private', userId);
    state.approvedPrivateUsers.delete(userId);
    state.pendingPrivateRequests.delete(userId);
    const historyDeleted = deletePrivateConversationHistory(userId);
    if (!historyDeleted) {
        statusMessage += ' Riwayat lokal di perangkat ini belum berhasil dihapus.';
    }

    const record = state.privateConnectionHistory.get(userId);
    if (record) {
        record.approved = false;
        record.disconnectedAt = null;
        record.lastConnectedAt = Date.now();
    }

    cancelPrivateConnectionTimers(userId);
    resetPrivateSession(userId, 'Chat pribadi diakhiri.', true);
    persistPrivateConnectionHistory();
    renderPrivateConnectionHistory();

    if (state.selectedPrivateUser?.id === userId) {
        state.privateMessageHistory = [];
        state.privateMessages.clear();
        const messages = el('#private-chat-messages');
        messages.replaceChildren();
        const empty = document.createElement('div');
        empty.className = 'chat-empty';
        empty.textContent = 'Riwayat pesan dihapus.';
        messages.append(empty);
        el('#private-chat-status').textContent = statusMessage;
        updatePrivateComposer();
    }

    renderPrivateOnlineUsers();
}

function purgeLegacyPrivateHistory() {
    try {
        for (const key of Object.keys(window.localStorage)) {
            if (key.startsWith(LEGACY_PRIVATE_HISTORY_PREFIX)) {
                window.localStorage.removeItem(key);
            }
        }
    } catch {
        // Penyimpanan lokal tidak tersedia, jadi tidak ada riwayat lama yang perlu dihapus.
    }
}

function renderPrivateOnlineUsers() {
    const list = el('#private-online-users');
    const count = el('#private-online-count');

    if (!list || !count) return;

    const users = [...state.privateOnlineUsers.values()]
        .sort((a, b) => a.name.localeCompare(b.name));

    count.textContent = String(users.length);
    list.replaceChildren();

    if (!users.length) {
        const empty = document.createElement('p');
        empty.className = 'empty-note';
        empty.textContent =
            'Belum ada pengguna lain yang online di IP publik yang sama.';

        list.append(empty);
        return;
    }

    for (const user of users) {
        const button = document.createElement('button');

        button.type = 'button';
        button.className = 'private-user-button';
        button.classList.toggle(
            'is-selected',
            state.selectedPrivateUser?.id === user.id,
        );

        const avatar = document.createElement('span');
        avatar.className = 'avatar';
        avatar.textContent = user.name.slice(0, 1).toUpperCase();

        const copy = document.createElement('span');
        copy.className = 'member-copy';

        const name = document.createElement('strong');
        name.textContent = user.name;

        const status = document.createElement('small');
        const connectionStatus = getPrivateUserConnectionStatus(String(user.id));
        status.className = `private-user-status ${connectionStatus.className}`;
        status.textContent = connectionStatus.label;

        copy.append(name, status);
        button.append(avatar, copy);
        appendUnreadBadge(button, 'private', user.id);

        button.addEventListener('click', () => {
            void selectPrivateUser(user);
        });

        list.append(button);
    }
}

function renderPrivateConnectionHistory() {
    const list = el('#private-connection-history');
    const count = el('#private-history-count');
    if (!list || !count) return;

    const entries = [...state.privateConnectionHistory.values()]
        .filter((entry) => entry.everConnected && entry.disconnectedAt !== null)
        .sort((a, b) => b.disconnectedAt - a.disconnectedAt);

    count.textContent = String(entries.length);
    list.replaceChildren();

    if (!entries.length) {
        const empty = document.createElement('p');
        empty.className = 'empty-note';
        empty.textContent = 'Belum ada riwayat koneksi.';
        list.append(empty);
        return;
    }

    for (const entry of entries) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'private-user-button';
        button.classList.toggle(
            'is-selected',
            state.selectedPrivateUser?.id === entry.id,
        );

        const avatar = document.createElement('span');
        avatar.className = 'avatar';
        avatar.textContent = entry.name.trim().charAt(0).toUpperCase() || '?';

        const copy = document.createElement('span');
        copy.className = 'member-copy';

        const name = document.createElement('strong');
        name.textContent = entry.name;

        const status = document.createElement('small');
        status.className = 'private-user-status is-disconnected';
        status.textContent = entry.approved
            ? 'Offline · sambung otomatis jika kembali <2 menit'
            : 'Offline · persetujuan baru diperlukan';

        copy.append(name, status);
        button.append(avatar, copy);
        appendUnreadBadge(button, 'private', entry.id);
        button.addEventListener('click', () => {
            void openPrivateConnectionHistory(entry);
        });
        list.append(button);
    }
}

async function openPrivateConnectionHistory(entry) {
    if (state.voiceRecorder) {
        await finishVoiceRecording(false);
    }

    state.selectedPrivateUser = { id: entry.id, name: entry.name };
    rememberLastPrivateUser(state.selectedPrivateUser);
    showPrivateChatView();
    el('#private-chat-title').textContent = entry.name;
    el('#private-chat-status').textContent = entry.approved
        ? 'Pengguna offline. Koneksi akan dipulihkan otomatis jika kembali dalam 2 menit.'
        : 'Pengguna offline. Persetujuan baru diperlukan untuk menyambung kembali.';
    loadPrivateMessages(entry.id);
    updatePrivateComposer();
    renderCallButtons();
    renderPrivateFileTransfers();
}

function getPrivateUserConnectionStatus(userId) {
    const peer = state.privateChatPeers.get(userId);

    if (peer?.channel?.readyState === 'open') {
        return { label: 'Chat terhubung', className: 'is-connected' };
    }

    if (state.pendingPrivateRequests.has(userId)) {
        return { label: 'Menunggu persetujuan', className: 'is-pending' };
    }

    if (state.approvedPrivateUsers.has(userId)) {
        if (['disconnected', 'failed', 'closed'].includes(peer?.pc.connectionState)) {
            return { label: 'Koneksi terputus', className: 'is-disconnected' };
        }

        return { label: 'Menghubungkan...', className: 'is-pending' };
    }

    if (state.privateConnectionHistory.get(userId)?.approved === false) {
        return { label: 'Online · persetujuan diperlukan', className: 'is-pending' };
    }

    return { label: 'Online · belum terhubung', className: 'is-idle' };
}


function showPrivateChatView() {
    if (el('#private-chat-panel').hidden) {
        state.privatePreviousView = {
            roomEmptyHidden: el('#room-empty').hidden,
            activeRoomHidden: el('#active-room').hidden,
        };
    }

    el('#room-empty').hidden = true;
    el('#active-room').hidden = true;
    el('#private-chat-panel').hidden = false;
    renderNavigationSelection();
    clearVisibleConversationUnread();
}

function restorePreviousChatView() {
    const previous = state.privatePreviousView;

    if (state.voiceRecorder?.context === 'private') {
        void finishVoiceRecording(false);
    }

    el('#private-chat-panel').hidden = true;

    el('#room-empty').hidden =
        previous?.roomEmptyHidden ?? false;

    el('#active-room').hidden =
        previous?.activeRoomHidden ?? true;

    state.privatePreviousView = null;
    renderNavigationSelection();
    clearVisibleConversationUnread();
}

function updatePrivateComposer() {
    const userId = state.selectedPrivateUser
        ? String(state.selectedPrivateUser.id)
        : '';
    const peer = userId ? state.privateChatPeers.get(userId) : null;
    const canSend = Boolean(
        userId
        && state.approvedPrivateUsers.has(userId)
        && peer?.channel?.readyState === 'open',
    );
    const placeholder = canSend
        ? 'Tulis pesan pribadi...'
        : state.pendingPrivateRequests.has(userId)
            ? 'Menunggu persetujuan pengguna...'
            : state.approvedPrivateUsers.has(userId)
                ? 'Menghubungkan...'
                : 'Pilih pengguna untuk meminta koneksi...';
    const emptyMessage = el('#private-chat-messages').querySelector('.chat-empty');

    el('#private-chat-input').disabled = !canSend;
    el('#private-chat-input').placeholder = placeholder;
    el('#private-attach-button').disabled = !canSend;
    el('#private-sticker-button').disabled = !canSend;
    el('#private-voice-button').disabled = !canSend;
    el('#private-send-button').disabled = !canSend;
    const voiceSend = el('#private-voice-send');
    if (voiceSend) voiceSend.disabled = !canSend;
    const endChatButton = el('#end-private-chat');
    if (endChatButton) {
        endChatButton.hidden = !(
            userId
            && state.approvedPrivateUsers.has(userId)
            && state.privateOnlineUsers.has(userId)
        );
    }

    if (emptyMessage) {
        emptyMessage.textContent = canSend
            ? 'Belum ada pesan pribadi. Mulai percakapan.'
            : state.pendingPrivateRequests.has(userId)
                ? 'Menunggu persetujuan pengguna sebelum kamu dapat mengirim pesan.'
                : state.approvedPrivateUsers.has(userId)
                    ? 'Persetujuan diterima. Menghubungkan...'
                    : userId
                        ? 'Chat dapat dimulai setelah pengguna menerima permintaan.'
                        : 'Belum ada pesan pribadi. Mulai percakapan.';
    }
}

async function selectPrivateUser(user) {
    if (state.voiceRecorder) {
        await finishVoiceRecording(false);
    }

    state.selectedPrivateUser = user;
    rememberLastPrivateUser(user);
    updatePrivateComposer();

    showPrivateChatView();

    el('#private-chat-title').textContent = user.name;
    el('#private-chat-status').textContent = 'Menunggu persetujuan pengguna...';

    renderPrivateOnlineUsers();
    renderCallButtons();
    loadPrivateMessages(user.id);
    updatePrivateComposer();
    renderPrivateFileTransfers();

    const userId = String(user.id);

        if (state.approvedPrivateUsers.has(userId)) {
        const existing = state.privateChatPeers.get(userId);

        if (existing?.channel?.readyState === 'open') {
            el('#private-chat-status').textContent = 'P2P terhubung';
            return;
        }

        try {
            await startPrivateChatOffer(user);
        } catch (error) {
            console.error(error);
            showToast(`Chat pribadi gagal: ${error.message}`, true);
        }

        return;
    }

    if (state.pendingPrivateRequests.has(userId)) {
        el('#private-chat-status').textContent =
            'Menunggu pengguna menerima permintaan...';
        return;
    }

    try {
        state.pendingPrivateRequests.set(userId, {
            name: user.name,
            time: Date.now(),
        });
        updatePrivateComposer();
        renderPrivateOnlineUsers();

        await sendPrivateSignal(userId, 'private-chat-request', {});

        el('#private-chat-status').textContent =
            'Permintaan dikirim. Menunggu persetujuan pengguna...';

    } catch (error) {
        state.pendingPrivateRequests.delete(userId);
        updatePrivateComposer();
        renderPrivateOnlineUsers();

        el('#private-chat-status').textContent =
            'Permintaan gagal dikirim.';

        showToast(`Permintaan gagal: ${error.message}`, true);
    }
}

function loadPrivateMessages(userId) {
    userId = String(userId);

    state.privateMessages.clear();
    let history = state.privateHistoryByUser.get(userId);

    if (!history) {
        history = readPrivateConversation(userId);
        state.privateHistoryByUser.set(userId, history);
    }

    state.privateMessageHistory = history;

    const list = el('#private-chat-messages');
    list.replaceChildren();

    for (const message of state.privateMessageHistory) {
        state.privateMessages.add(String(message.id));
        renderPrivateMessage(message);
    }

    if (!state.privateMessageHistory.length) {
        const empty = document.createElement('div');
        empty.className = 'chat-empty';
        empty.textContent = 'Belum ada pesan pribadi. Mulai percakapan.';
        list.append(empty);
    }
}

function readPrivateConversation(userId) {
    try {
        const stored = JSON.parse(
            window.localStorage.getItem(privateChatHistoryKey(userId)) ?? '[]',
        );
        return Array.isArray(stored)
            ? stored.map(normalizeStoredPrivateMessage).filter(Boolean).slice(-MAX_PRIVATE_HISTORY_MESSAGES)
            : [];
    } catch (error) {
        console.error('Gagal membaca riwayat chat pribadi.', error);
        showToast('Riwayat chat pribadi tidak dapat dibaca dari browser.', true);
        return [];
    }
}

function savePrivateMessages() {
    if (!state.selectedPrivateUser) return;

    savePrivateConversation(
        String(state.selectedPrivateUser.id),
        state.privateMessageHistory,
    );
}

function privateChatHistoryKey(userId) {
    return `${PRIVATE_CHAT_HISTORY_KEY_PREFIX}:${state.user.id}:${userId}`;
}

function rememberLastPrivateUser(user) {
    const id = String(user?.id ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return;

    try {
        window.localStorage.setItem(LAST_PRIVATE_CHAT_KEY, JSON.stringify({
            id,
            name: String(user.name ?? 'Pengguna').slice(0, 40),
        }));
    } catch (error) {
        console.error('Gagal menyimpan percakapan pribadi terakhir.', error);
        showToast('Percakapan terakhir tidak dapat disimpan di browser.', true);
    }
}

function forgetLastPrivateUser(userId = null) {
    try {
        if (userId !== null) {
            const lastUser = JSON.parse(
                window.localStorage.getItem(LAST_PRIVATE_CHAT_KEY) ?? 'null',
            );
            if (String(lastUser?.id) !== String(userId)) return;
        }

        window.localStorage.removeItem(LAST_PRIVATE_CHAT_KEY);
    } catch (error) {
        console.error('Gagal menghapus pilihan percakapan terakhir.', error);
        showToast('Pilihan percakapan terakhir tidak dapat dihapus.', true);
    }
}

function restoreLastPrivateChat() {
    let user;

    try {
        const stored = JSON.parse(
            window.localStorage.getItem(LAST_PRIVATE_CHAT_KEY) ?? 'null',
        );
        if (
            !stored
            || !/^[0-9a-f-]{36}$/i.test(stored.id)
            || typeof stored.name !== 'string'
        ) return;

        user = { id: stored.id, name: stored.name.slice(0, 40) };
    } catch (error) {
        console.error('Gagal membaca percakapan pribadi terakhir.', error);
        showToast('Percakapan terakhir tidak dapat dipulihkan dari browser.', true);
        return;
    }

    state.selectedPrivateUser = user;
    showPrivateChatView();
    el('#private-chat-title').textContent = user.name;
    el('#private-chat-status').textContent =
        'Riwayat chat dipulihkan. Menunggu pengguna online.';
    updatePrivateComposer();
    loadPrivateMessages(user.id);
    updatePrivateComposer();
    renderCallButtons();
}

function normalizeStoredPrivateMessage(message) {
    const validMessageId = typeof message?.id === 'string'
        && (
            /^[0-9a-f-]{36}$/i.test(message.id)
            || /^(?:img|vid)-[0-9a-f-]{36}$/i.test(message.id)
        );

    if (
        !message
        || typeof message !== 'object'
        || !validMessageId
        || !/^[0-9a-f-]{36}$/i.test(String(message.user_id))
        || typeof message.user_name !== 'string'
        || message.user_name.length > 40
        || typeof message.body !== 'string'
        || message.body.length > 2000
        || typeof message.created_at !== 'string'
        || message.created_at.length > 50
    ) return null;

    const stored = {
        id: message.id,
        user_id: String(message.user_id),
        user_name: message.user_name,
        body: message.body,
        created_at: message.created_at,
    };

    if (message.kind === 'image' && typeof message.image?.name === 'string') {
        stored.kind = 'image';
        stored.image = { name: message.image.name.slice(0, 255) };
    } else if (message.kind === 'video' && typeof message.video?.name === 'string') {
        stored.kind = 'video';
        stored.video = { name: message.video.name.slice(0, 255) };
    } else if (message.kind === 'voice' && typeof message.voice?.mime_type === 'string') {
        stored.kind = 'voice';
        stored.voice = {
            mime_type: message.voice.mime_type.slice(0, 100),
            duration: Number.isFinite(message.voice.duration)
                ? message.voice.duration
                : 0,
            size: Number.isFinite(message.voice.size) ? message.voice.size : 0,
        };
    } else if (message.kind === 'sticker') {
        stored.kind = 'sticker';
        stored.sticker = {};
        if (typeof message.sticker?.id === 'string') {
            stored.sticker.id = message.sticker.id.slice(0, 80);
        }

        if (
            typeof message.sticker?.dataUrl === 'string'
            && message.sticker.dataUrl.length <= 64_000
            && /^data:image\/(?:webp|png|jpeg);base64,/i.test(message.sticker.dataUrl)
        ) {
            stored.sticker.dataUrl = message.sticker.dataUrl;
        }
    }

    return stored;
}

function savePrivateConversation(userId, messages) {
    const history = messages.slice(-MAX_PRIVATE_HISTORY_MESSAGES);
    state.privateHistoryByUser.set(userId, history);

    const storedMessages = history
        .map(normalizeStoredPrivateMessage)
        .filter(Boolean);
    let serialized = JSON.stringify(storedMessages);

    while (serialized.length > MAX_PRIVATE_HISTORY_STORAGE_CHARS && storedMessages.length > 1) {
        storedMessages.shift();
        serialized = JSON.stringify(storedMessages);
    }

    try {
        window.localStorage.setItem(privateChatHistoryKey(userId), serialized);
    } catch (error) {
        console.error('Gagal menyimpan riwayat chat pribadi.', error);
        showToast('Riwayat chat pribadi tidak dapat disimpan di browser.', true);
    }
}

function renameMessageAuthor(messages, userId, name) {
    let changed = false;

    for (const message of messages) {
        if (
            String(message.user_id) === String(userId)
            && message.user_name !== name
        ) {
            message.user_name = name;
            changed = true;
        }
    }

    return changed;
}

function updateMessageAuthorLabels(containerSelector, userId, name) {
    if (String(userId) === String(state.user.id)) return;

    for (const row of el(containerSelector).querySelectorAll('.chat-message')) {
        if (row.dataset.userId !== String(userId)) continue;
        const label = row.querySelector('.message-meta strong');
        if (label) label.textContent = name;
    }
}

function updateRoomMessageAuthor(userId, name) {
    if (renameMessageAuthor(state.messageHistory, userId, name)) {
        saveLocalMessages();
    }

    updateMessageAuthorLabels('#chat-messages', userId, name);
}

function updatePrivateMessageAuthor(peerId, userId, name) {
    peerId = String(peerId);
    userId = String(userId);
    const history = state.privateHistoryByUser.get(peerId)
        ?? readPrivateConversation(peerId);
    state.privateHistoryByUser.set(peerId, history);

    let changed = renameMessageAuthor(history, userId, name);
    const isSelected = state.selectedPrivateUser?.id === peerId;

    if (isSelected) {
        changed = renameMessageAuthor(state.privateMessageHistory, userId, name) || changed;
    }

    if (changed) {
        savePrivateConversation(
            peerId,
            isSelected ? state.privateMessageHistory : history,
        );
    }

    if (isSelected) {
        updateMessageAuthorLabels('#private-chat-messages', userId, name);
    }
}

function updateOwnMessageAuthors(name) {
    const userId = String(state.user.id);
    updateRoomMessageAuthor(userId, name);

    const privateHistoryPrefix =
        `${PRIVATE_CHAT_HISTORY_KEY_PREFIX}:${state.user.id}:`;
    const conversationIds = new Set(state.privateHistoryByUser.keys());

    try {
        for (const key of Object.keys(window.localStorage)) {
            if (key.startsWith(privateHistoryPrefix)) {
                conversationIds.add(key.slice(privateHistoryPrefix.length));
            }
        }
    } catch (error) {
        console.error('Gagal mencari riwayat chat pribadi.', error);
        showToast('Sebagian riwayat chat pribadi mungkin belum diperbarui.', true);
    }

    if (state.selectedPrivateUser) {
        conversationIds.add(String(state.selectedPrivateUser.id));
    }

    for (const peerId of conversationIds) {
        updatePrivateMessageAuthor(peerId, userId, name);
    }
}

function renderPrivateMessage(message) {
    const list = el('#private-chat-messages');
    list.querySelector('.chat-empty')?.remove();

    const own = String(message.user_id) === String(state.user.id);

    const row = document.createElement('article');
    row.className = `chat-message${own ? ' is-own' : ''}`;
    row.dataset.userId = String(message.user_id);

    const meta = document.createElement('div');
    meta.className = 'message-meta';

    const name = document.createElement('strong');
    name.textContent = own ? 'Kamu' : (message.user_name || 'Pengguna');

    const time = document.createElement('span');
    time.textContent = formatTime(message.created_at);

    meta.append(name, time);

    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';
    renderMessageContent(bubble, message);

    row.append(meta, bubble);
    list.append(row);
    list.scrollTop = list.scrollHeight;
}

function addPrivateMessage(message, fromUserId) {
    if (
        !message?.id
        || String(message.user_id) !== String(fromUserId)
        || typeof message.body !== 'string'
        || message.body.length > 2000
        || state.privateMessages.has(String(message.id))
    ) return;

    countIncomingMessage('private', fromUserId);
    state.privateMessages.add(String(message.id));

    if (state.selectedPrivateUser?.id === String(fromUserId)) {
        state.privateMessageHistory.push(message);
        state.privateMessageHistory =
            state.privateMessageHistory.slice(-100);

        renderPrivateMessage(message);
        savePrivateMessages();
    } else {
        const userId = String(fromUserId);
        const history = state.privateHistoryByUser.get(userId) ?? [];

        history.push(message);
        savePrivateConversation(userId, history);
    }
}

function makePrivateChatPeer(user, initiator) {
    const userId = String(user.id);
    const existing = state.privateChatPeers.get(userId);

    if (existing) return existing;

    const peer = {
        user,
        pc: new RTCPeerConnection({ iceServers: ICE_SERVERS }),
        channel: null,
        fileChannel: null,
        initiator,
        offering: false,
        receivingPrivateFile: null,
    };

    state.privateChatPeers.set(userId, peer);

    peer.pc.addEventListener('icecandidate', (event) => {
        if (!event.candidate) return;

        void sendPrivateSignal(userId, 'private-chat-candidate', {
            candidate: event.candidate.toJSON(),
        }).catch((error) => showToast(error.message, true));
    });

    peer.pc.addEventListener('datachannel', (event) => {
        if (event.channel.label === 'private-chat') {
            bindPrivateChatChannel(userId, event.channel);
        }

        if (event.channel.label === 'private-file') {
            bindPrivateFileChannel(userId, event.channel);
        }
    });

    peer.pc.addEventListener('connectionstatechange', () => {
        if (!state.approvedPrivateUsers.has(userId)) return;

        if (peer.pc.connectionState === 'connected') {
            markPrivateConnectionOnline(userId, peer.user.name);
        }

        if (peer.pc.connectionState === 'disconnected') {
            markPrivateConnectionOffline(userId, peer.user.name);
            if (state.selectedPrivateUser?.id === userId) {
                el('#private-chat-status').textContent =
                    'Koneksi terputus sementara. Mencoba menyambung kembali...';
            }
        }

        if (peer.pc.connectionState === 'failed') {
            markPrivateConnectionOffline(userId, peer.user.name);
            closePrivateChatPeer(userId);

            if (state.selectedPrivateUser?.id === userId) {
                el('#private-chat-status').textContent =
                    'Koneksi terputus. Mencoba menyambung kembali...';
            }
        }
    });

    if (initiator) {
        bindPrivateChatChannel(
            userId,
            peer.pc.createDataChannel('private-chat', { ordered: true }),
        );

        bindPrivateFileChannel(
            userId,
            peer.pc.createDataChannel('private-file', { ordered: true }),
        );
    }

    return peer;
}

function bindPrivateChatChannel(userId, channel) {
    const peer = state.privateChatPeers.get(String(userId));

    if (!peer || channel.label !== 'private-chat') return;

    peer.channel = channel;

    channel.addEventListener('message', (event) => {
        if (
            !state.approvedPrivateUsers.has(String(userId))
            || state.privateChatPeers.get(String(userId)) !== peer
        ) return;

        let frame;

        try {
            frame = JSON.parse(event.data);
        } catch {
            return;
        }

       if (frame.type === 'private.chat.message') {
            setPrivatePeerTyping(String(userId), false);
            addPrivateMessage(frame.message, String(userId));
        }

        if (frame.type === 'private.chat.typing') {
            setPrivatePeerTyping(String(userId), Boolean(frame.isTyping));
        }

        if (frame.type?.startsWith('voice.')) {
            receiveVoiceNoteFrame('private', String(userId), frame, (message) => {
                addPrivateMessage(message, String(userId));
            });
        }

        if (frame.type?.startsWith('private.file.')) {
            handlePrivateFileControl(String(userId), frame);
        }
    });

    channel.addEventListener('open', () => {
        if (!state.approvedPrivateUsers.has(String(userId))) {
            channel.close();
            return;
        }

        markPrivateConnectionOnline(String(userId), peer.user.name);
        renderPrivateOnlineUsers();

        if (state.selectedPrivateUser?.id === String(userId)) {
            el('#private-chat-status').textContent = 'P2P terhubung';
            updatePrivateComposer();
        }
    });

    channel.addEventListener('close', () => {
        if (
            state.privateChatPeers.get(String(userId)) === peer
            && peer.pc.connectionState !== 'connected'
            && state.approvedPrivateUsers.has(String(userId))
        ) {
            markPrivateConnectionOffline(String(userId), peer.user.name);
        }
        renderPrivateOnlineUsers();
        updatePrivateComposer();
    });
}

function bindPrivateFileChannel(userId, channel) {
    const peer = state.privateChatPeers.get(String(userId));

    if (!peer || channel.label !== 'private-file') return;

    peer.fileChannel = channel;
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = 256 * 1024;

    channel.addEventListener('message', (event) => {
        if (
            !state.approvedPrivateUsers.has(String(userId))
            || state.privateChatPeers.get(String(userId)) !== peer
        ) return;

        void receivePrivateFileData(peer, event.data);
    });

    channel.addEventListener('error', () => {
        showToast('Koneksi transfer file pribadi mengalami error.', true);
    });
}

function handlePrivateFileControl(userId, frame) {
    const transfer = frame.transfer;
    const peer = state.privateChatPeers.get(userId);

    if (frame.type === 'private.file.request') {
        if (
            !transfer?.id
            || typeof transfer.file_name !== 'string'
            || transfer.file_name.length > 255
            || !Number.isSafeInteger(transfer.file_size)
            || transfer.file_size < 1
            || transfer.file_size > MAX_FILE_SIZE
            || typeof transfer.mime_type !== 'string'
        ) return;

        if (state.privateFileTransfers.has(transfer.id)) return;

        state.privateFileTransfers.set(transfer.id, {
            ...transfer,
            senderId: userId,
            receiverId: String(state.user.id),
            direction: 'incoming',
            status: 'pending',
            percent: 0,
            chunks: [],
            receivedBytes: 0,
        });

        renderPrivateFileTransfers();
        showToast(`${transfer.file_name} meminta izin untuk dikirim.`);
        return;
    }

    if (frame.type === 'private.file.response') {
        const current = state.privateFileTransfers.get(frame.transferId);

        if (
            !current
            || current.direction !== 'outgoing'
            || current.receiverId !== userId
            || current.status !== 'pending'
        ) return;

        if (frame.accepted !== true) {
            current.status = 'declined';
            renderPrivateFileTransfers();
            showToast('Penerima menolak file.');
            return;
        }

        current.status = 'accepted';
        renderPrivateFileTransfers();

        if (peer) {
            void sendPrivateFile(peer, current);
        }

        return;
    }

    if (frame.type === 'private.file.complete') {
        const current = state.privateFileTransfers.get(frame.transferId);

        if (!current || current.direction !== 'outgoing') return;

        const isImage = isImageMimeType(current.mime_type, current.file_name);
        const isVideo = !isImage && isVideoMimeType(current.mime_type, current.file_name);
        if ((isImage || isVideo) && current.file) {
            const mediaUrl = URL.createObjectURL(current.file);
            const message = {
                id: `${isVideo ? 'vid' : 'img'}-${current.id}`,
                user_id: state.user.id,
                user_name: state.user.name,
                body: `[${isVideo ? 'Video' : 'Foto'}] ${current.file_name}`,
                kind: isVideo ? 'video' : 'image',
                ...(isVideo
                    ? { video: { name: current.file_name } }
                    : { image: { name: current.file_name } }),
                created_at: new Date().toISOString(),
            };
            state.chatImageUrls.set(message.id, mediaUrl);
            if (!state.privateMessages.has(message.id)) {
                state.privateMessages.add(message.id);
                if (state.selectedPrivateUser?.id === String(current.receiverId)) {
                    state.privateMessageHistory.push(message);
                    state.privateMessageHistory = state.privateMessageHistory.slice(-100);
                    renderPrivateMessage(message);
                    savePrivateMessages();
                } else {
                    const history = state.privateHistoryByUser.get(String(current.receiverId)) ?? [];
                    history.push(message);
                    savePrivateConversation(String(current.receiverId), history);
                }
            }
            state.privateFileTransfers.delete(current.id);
            renderPrivateFileTransfers();
            return;
        }

        current.status = 'completed';
        current.percent = 100;
        renderPrivateFileTransfers();
        showToast('File berhasil diterima pengguna tujuan.');
    }
}

function onPrivateFileSelection(event) {
    const file = event.currentTarget.files?.[0] ?? null;

    if (file && file.size > MAX_FILE_SIZE) {
        event.currentTarget.value = '';
        state.privateSelectedFile = null;
        if (el('#private-file-selected')) {
            el('#private-file-selected').textContent = 'Ukuran file maksimal 100 MB.';
        }
        showToast('Ukuran file melebihi batas 100 MB.', true);
        return;
    }

    state.privateSelectedFile = file;

    if (el('#private-file-selected')) {
        el('#private-file-selected').textContent = file
            ? `${file.name} (${formatBytes(file.size)})`
            : 'Belum ada file yang dipilih.';
    }

    if (file) {
        sendPrivateFileRequest();
    }
}

function sendPrivateFileRequest() {
    const user = state.selectedPrivateUser;
    const file = state.privateSelectedFile;

    if (!user || !file) {
        showToast('Pilih file terlebih dahulu.', true);
        return;
    }

    const peer = state.privateChatPeers.get(String(user.id));

    if (peer?.channel?.readyState !== 'open') {
        showToast('Koneksi chat pribadi belum siap.', true);
        return;
    }

    const transfer = {
        id: crypto.randomUUID(),
        file_name: file.name,
        file_size: file.size,
        mime_type: file.type || 'application/octet-stream',
        senderId: String(state.user.id),
        receiverId: String(user.id),
        direction: 'outgoing',
        status: 'pending',
        percent: 0,
        file,
    };

    try {
        peer.channel.send(JSON.stringify({
            type: 'private.file.request',
            transfer: {
                id: transfer.id,
                file_name: transfer.file_name,
                file_size: transfer.file_size,
                mime_type: transfer.mime_type,
            },
        }));

        state.privateFileTransfers.set(transfer.id, transfer);
        state.privateSelectedFile = null;

        el('#private-file-input').value = '';
        if (el('#private-file-selected')) {
            el('#private-file-selected').textContent = 'Belum ada file yang dipilih.';
        }

        renderPrivateFileTransfers();
        showToast('Permintaan pengiriman file berhasil dikirim.');
    } catch (error) {
        showToast(`Permintaan file gagal: ${error.message}`, true);
    }
}

function respondPrivateFile(transferId, accepted) {
    const transfer = state.privateFileTransfers.get(transferId);

    if (
        !transfer
        || transfer.direction !== 'incoming'
        || transfer.status !== 'pending'
    ) return;

    const peer = state.privateChatPeers.get(transfer.senderId);

    if (peer?.channel?.readyState !== 'open') {
        showToast('Koneksi chat pengirim terputus.', true);
        return;
    }

    try {
        peer.channel.send(JSON.stringify({
            type: 'private.file.response',
            transferId,
            accepted,
        }));

        transfer.status = accepted ? 'accepted' : 'declined';
        renderPrivateFileTransfers();

        if (accepted) {
            showToast('Kamu menerima permintaan file.');
        } else {
            showToast('Permintaan file ditolak.');
        }
    } catch (error) {
        showToast(`Gagal mengirim respons: ${error.message}`, true);
    }
}

function waitForPrivateFileChannel(channel) {
    if (channel.readyState === 'open') {
        return Promise.resolve();
    }

    if (channel.readyState === 'closed') {
        return Promise.reject(new Error('Koneksi file sudah terputus.'));
    }

    return new Promise((resolve, reject) => {
        const cleanup = () => {
            channel.removeEventListener('open', onOpen);
            channel.removeEventListener('close', onClose);
        };

        const onOpen = () => {
            cleanup();
            resolve();
        };

        const onClose = () => {
            cleanup();
            reject(new Error('Koneksi file terputus.'));
        };

        channel.addEventListener('open', onOpen, { once: true });
        channel.addEventListener('close', onClose, { once: true });
    });
}

async function sendPrivateFile(peer, transfer) {
    const channel = peer.fileChannel;
    const file = transfer.file;

    if (!channel || !file) {
        transfer.status = 'failed';
        renderPrivateFileTransfers();
        showToast('Data file atau koneksi file tidak tersedia.', true);
        return;
    }

    try {
        await waitForPrivateFileChannel(channel);

        channel.send(JSON.stringify({
            type: 'start',
            transferId: transfer.id,
            fileName: transfer.file_name,
            fileSize: transfer.file_size,
            mimeType: transfer.mime_type,
        }));

        let sent = 0;

        while (sent < file.size) {
            if (channel.readyState !== 'open') {
                throw new Error('Koneksi transfer terputus.');
            }

            if (channel.bufferedAmount > 1024 * 1024) {
                await waitForBufferedAmount(channel);
            }

            const chunk = await file.slice(
                sent,
                sent + CHUNK_SIZE,
            ).arrayBuffer();

            channel.send(chunk);
            sent += chunk.byteLength;

            transfer.percent = Math.min(
                99,
                Math.floor((sent / file.size) * 100),
            );

            renderPrivateFileTransfers();
        }

        channel.send(JSON.stringify({
            type: 'end',
            transferId: transfer.id,
        }));

        transfer.status = 'sent';
        transfer.percent = 100;

        renderPrivateFileTransfers();
        showToast('File selesai dikirim. Menunggu konfirmasi penerima.');
    } catch (error) {
        transfer.status = 'failed';
        renderPrivateFileTransfers();
        showToast(`Transfer file gagal: ${error.message}`, true);
    }
}

async function receivePrivateFileData(peer, data) {
    if (typeof data === 'string') {
        let frame;

        try {
            frame = JSON.parse(data);
        } catch {
            showToast('Metadata file pribadi tidak valid.', true);
            return;
        }

        if (frame.type === 'start') {
            const transfer = state.privateFileTransfers.get(frame.transferId);

            if (
                !transfer
                || transfer.direction !== 'incoming'
                || transfer.status !== 'accepted'
                || frame.fileSize !== transfer.file_size
                || frame.fileName !== transfer.file_name
            ) {
                showToast('Data file tidak sesuai permintaan.', true);
                return;
            }

            transfer.chunks = [];
            transfer.receivedBytes = 0;
            peer.receivingPrivateFile = transfer.id;

            renderPrivateFileTransfers();
            return;
        }

        if (frame.type === 'end') {
            const transfer = state.privateFileTransfers.get(frame.transferId);

            if (
                !transfer
                || peer.receivingPrivateFile !== transfer.id
                || transfer.receivedBytes !== transfer.file_size
            ) {
                showToast('Ukuran file yang diterima tidak sesuai.', true);
                return;
            }

            const blob = new Blob(transfer.chunks, {
                type: transfer.mime_type,
            });

            peer.receivingPrivateFile = null;

            const isImage = isImageMimeType(transfer.mime_type, transfer.file_name);
            const isVideo = !isImage && isVideoMimeType(transfer.mime_type, transfer.file_name);
            if (isImage || isVideo) {
                const mediaUrl = URL.createObjectURL(blob);
                const senderName = state.privateOnlineUsers.get(transfer.senderId)?.name
                    || state.selectedPrivateUser?.name
                    || 'Pengguna';
                const message = {
                    id: `${isVideo ? 'vid' : 'img'}-${transfer.id}`,
                    user_id: transfer.senderId,
                    user_name: senderName,
                    body: `[${isVideo ? 'Video' : 'Foto'}] ${transfer.file_name}`,
                    kind: isVideo ? 'video' : 'image',
                    ...(isVideo
                        ? { video: { name: transfer.file_name } }
                        : { image: { name: transfer.file_name } }),
                    created_at: new Date().toISOString(),
                };
                state.chatImageUrls.set(message.id, mediaUrl);
                addPrivateMessage(message, transfer.senderId);
                state.privateFileTransfers.delete(transfer.id);
                renderPrivateFileTransfers();
            } else {
                transfer.downloadUrl = URL.createObjectURL(blob);
                transfer.downloadName = transfer.file_name;
                transfer.status = 'completed';
                transfer.percent = 100;
                renderPrivateFileTransfers();
                showToast(`File ${transfer.file_name} berhasil diterima.`);
            }

            if (peer.channel?.readyState === 'open') {
                peer.channel.send(JSON.stringify({
                    type: 'private.file.complete',
                    transferId: transfer.id,
                }));
            }
        }

        return;
    }

    if (!(data instanceof ArrayBuffer)) return;

    const transferId = peer.receivingPrivateFile;
    const transfer = transferId
        ? state.privateFileTransfers.get(transferId)
        : null;

    if (!transfer || transfer.status !== 'accepted') return;

    if (
        data.byteLength > CHUNK_SIZE
        || transfer.receivedBytes + data.byteLength > transfer.file_size
    ) {
        transfer.status = 'failed';
        peer.receivingPrivateFile = null;
        renderPrivateFileTransfers();
        showToast('Ukuran potongan file tidak valid.', true);
        return;
    }

    transfer.chunks.push(data);
    transfer.receivedBytes += data.byteLength;

    transfer.percent = Math.min(
        99,
        Math.floor((transfer.receivedBytes / transfer.file_size) * 100),
    );

    renderPrivateFileTransfers();
}

function renderPrivateFileTransfers() {
    const container = el('#private-file-transfers');

    if (!container) return;

    container.replaceChildren();

    const transfers = [...state.privateFileTransfers.values()]
        .filter((transfer) => (
            transfer.senderId === String(state.selectedPrivateUser?.id)
            || transfer.receiverId === String(state.selectedPrivateUser?.id)
        ));

    if (!transfers.length) {
        if (el('#private-file-section')) el('#private-file-section').hidden = true;
        return;
    }

    if (el('#private-file-section')) el('#private-file-section').hidden = false;

    for (const transfer of transfers) {
        const item = document.createElement('article');
        item.className = 'private-file-item';

        const info = document.createElement('div');
        info.className = 'private-file-info';

        const name = document.createElement('strong');
        name.textContent = transfer.file_name;

        const details = document.createElement('small');
        details.textContent =
            `${formatBytes(transfer.file_size)} · ${privateFileStatus(transfer)}`;

        const progress = document.createElement('div');
        progress.className = 'transfer-progress';

        const bar = document.createElement('span');
        bar.style.width = `${transfer.percent || 0}%`;
        progress.append(bar);

        info.append(name, details, progress);
        item.append(info);

        if (
            transfer.direction === 'incoming'
            && transfer.status === 'pending'
        ) {
            const controls = document.createElement('div');
            controls.className = 'private-file-controls';

            const accept = document.createElement('button');
            accept.type = 'button';
            accept.className = 'button button-small private-file-accept';
            accept.textContent = 'Terima';
            accept.addEventListener('click', () => {
                respondPrivateFile(transfer.id, true);
            });

            const decline = document.createElement('button');
            decline.type = 'button';
            decline.className = 'button button-outline button-small';
            decline.textContent = 'Tolak';
            decline.addEventListener('click', () => {
                respondPrivateFile(transfer.id, false);
            });

            controls.append(accept, decline);
            item.append(controls);
        }

        if (transfer.downloadUrl && transfer.status === 'completed') {
            const download = document.createElement('a');
            download.href = transfer.downloadUrl;
            download.download = transfer.downloadName;
            download.className = 'private-file-download';
            download.textContent = 'Unduh file';
            item.append(download);
        }

        container.append(item);
    }
}

function privateFileStatus(transfer) {
    const labels = {
        pending: transfer.direction === 'incoming'
            ? 'Menunggu keputusanmu'
            : 'Menunggu penerima',
        accepted: 'Diterima, memulai transfer',
        sent: 'Terkirim, menunggu konfirmasi',
        completed: 'Selesai',
        declined: 'Ditolak',
        failed: 'Gagal',
    };

    return labels[transfer.status] || transfer.status;
}

function closePrivateChatPeer(userId, clearApproval = false) {
    userId = String(userId);

    const peer = state.privateChatPeers.get(userId);

    if (peer) {
        peer.channel?.close();
        peer.pc.close();
    }

    state.privateChatPeers.delete(userId);
    state.privateChatCandidates.delete(userId);
    state.pendingPrivateRequests.delete(userId);
    if (clearApproval) state.approvedPrivateUsers.delete(userId);

    discardIncomingVoiceNotes('private', userId);
    updatePrivateComposer();

    renderPrivateOnlineUsers();
}

async function startPrivateChatOffer(user) {
    if (!state.approvedPrivateUsers.has(String(user.id))) {
        return;
    }

    const peer = makePrivateChatPeer(user, true);

    if (!peer.initiator || peer.offering || peer.pc.localDescription) {
        return;
    }

    peer.offering = true;

    try {
        const offer = await peer.pc.createOffer();

        await peer.pc.setLocalDescription(offer);

        await sendPrivateSignal(user.id, 'private-chat-offer', {
            description: peer.pc.localDescription,
        });
    } catch (error) {
        markPrivateConnectionOffline(user.id, user.name);
        closePrivateChatPeer(user.id);
        showToast(`Chat pribadi gagal dimulai: ${error.message}`, true);
    }
}

async function sendPrivateSignal(to, type, payload) {
    if (!state.privateChannel) {
        throw new Error('Koneksi jaringan untuk chat pribadi belum tersedia.');
    }

    return state.privateChannel.publish('signal', {
        scope: 'private-chat',
        to: String(to),
        session: PRIVATE_SESSION_ID,
        to_session: state.privateOnlineUsers.get(String(to))?.session ?? null,
        type,
        payload,
    });
}

async function endPrivateChat() {
    const user = state.selectedPrivateUser;
    if (
        !user
        || !state.approvedPrivateUsers.has(String(user.id))
        || !state.privateOnlineUsers.has(String(user.id))
    ) return;

    const confirmed = await showAppConfirm({
        title: 'Akhiri chat pribadi',
        message: `Akhiri komunikasi dengan ${user.name}? Semua riwayat pesan di chat ini akan dihapus dari kedua perangkat.`,
    });
    if (!confirmed) return;

    let notificationFailed = false;
    try {
        await sendPrivateSignal(user.id, 'private-chat-ended', {});
    } catch (error) {
        console.error('Pemberitahuan pengakhiran chat pribadi gagal dikirim.', error);
        notificationFailed = true;
    }

    applyPrivateConversationEnded(
        user.id,
        'Chat diakhiri dan riwayat pesan dihapus. Pilih pengguna lagi untuk meminta persetujuan baru.',
    );

    if (notificationFailed) {
        showToast('Riwayat pesan dihapus di perangkat ini, tetapi pemberitahuan ke pengguna lain gagal dikirim.', true);
    } else {
        showToast('Chat diakhiri dan riwayat pesan dihapus. Persetujuan baru diperlukan untuk memulai lagi.');
    }
}

async function handlePrivateSignal(message) {
    const signal = message?.data;
    const identity = parseRoomClientId(message?.clientId);
    const from = identity?.userId;

    if (
        !signal
        || !['private-chat', 'call'].includes(signal.scope)
        || !identity
        || identity.fingerprint !== state.privateNetworkFingerprint
        || signal.to !== String(state.user.id)
        || from === String(state.user.id)
        || (signal.to_session && signal.to_session !== PRIVATE_SESSION_ID)
    ) return;

    const user = state.privateOnlineUsers.get(from);

    if (!user) return;

    // Sinyal dari tab lama pengguna ini (sebelum refresh) tidak boleh menyambung ulang
    // koneksi atau riwayat sesi lama.
    if (user.session && signal.session !== user.session) return;

    if (
        signal.scope === 'private-chat'
        && signal.type === 'private-chat-ended'
        && state.approvedPrivateUsers.has(from)
    ) {
        applyPrivateConversationEnded(
            from,
            `${user.name} mengakhiri chat. Riwayat pesan dihapus; persetujuan baru diperlukan untuk memulai lagi.`,
        );
        showToast(`${user.name} mengakhiri chat pribadi. Riwayat pesan dihapus.`);
        return;
    }

    if (signal.scope === 'call') {
        if (!state.approvedPrivateUsers.has(from)) return;

        await handleCallSignal(from, user, signal);
        return;
    }

    try {
        let peer = state.privateChatPeers.get(from);

        if (signal.type === 'private-chat-request') {
            if (state.approvedPrivateUsers.has(from)) {
                await sendPrivateSignal(
                    from,
                    'private-chat-request-accepted',
                    {},
                );
                return;
            }

            const accepted = await showAppConfirm({
                title: 'Permintaan Chat Pribadi',
                message: `${user.name} ingin terhubung dengan kamu melalui chat pribadi.`,
            });

            if (!accepted) {
                await sendPrivateSignal(
                    from,
                    'private-chat-request-rejected',
                    {},
                );

                return;
            }

            state.approvedPrivateUsers.add(from);
            rememberPrivateConnection(user, true);
            renderPrivateOnlineUsers();

            await sendPrivateSignal(
                from,
                'private-chat-request-accepted',
                {},
            );

            state.selectedPrivateUser = user;
            rememberLastPrivateUser(user);
            updatePrivateComposer();

            showPrivateChatView();

            el('#private-chat-title').textContent = user.name;
            el('#private-chat-status').textContent =
                'Permintaan diterima. Menghubungkan...';

            renderPrivateOnlineUsers();
            loadPrivateMessages(user.id);
            updatePrivateComposer();
            return;
        }

        if (signal.type === 'private-chat-request-accepted') {
            state.pendingPrivateRequests.delete(from);
            state.approvedPrivateUsers.add(from);
            rememberPrivateConnection(user, true);
            updatePrivateComposer();
            renderPrivateOnlineUsers();

            if (state.selectedPrivateUser?.id === from) {
                el('#private-chat-status').textContent =
                    'Permintaan diterima. Menghubungkan...';
            }

            await startPrivateChatOffer(user);
            return;
        }

        if (signal.type === 'private-chat-request-rejected') {
            state.pendingPrivateRequests.delete(from);
            state.approvedPrivateUsers.delete(from);
            updatePrivateComposer();
            renderPrivateOnlineUsers();

            if (state.selectedPrivateUser?.id === from) {
                el('#private-chat-status').textContent =
                    'Permintaan koneksi ditolak.';
            }

            showToast(`${user.name} menolak permintaan koneksi.`, true);
            return;
        }

        if (!state.approvedPrivateUsers.has(from)) return;

        if (signal.type === 'private-chat-offer') {
            if (peer?.pc.remoteDescription) return;

            if (!peer) {
                peer = makePrivateChatPeer(user, false);
            }

            await peer.pc.setRemoteDescription(
                signal.payload.description,
            );

            await drainPrivateChatCandidates(from, peer);

            const answer = await peer.pc.createAnswer();

            await peer.pc.setLocalDescription(answer);

            await sendPrivateSignal(from, 'private-chat-answer', {
                description: peer.pc.localDescription,
            });

            if (!state.selectedPrivateUser) {
                state.selectedPrivateUser = user;

                showPrivateChatView();

                el('#private-chat-title').textContent = user.name;
                el('#private-chat-status').textContent =
                    'Menghubungkan...';

                renderPrivateOnlineUsers();
                loadPrivateMessages(user.id);
                updatePrivateComposer();
            }

        } else if (signal.type === 'private-chat-answer') {
            if (!peer?.initiator || peer.pc.remoteDescription) return;

            await peer.pc.setRemoteDescription(
                signal.payload.description,
            );

            await drainPrivateChatCandidates(from, peer);

        } else if (signal.type === 'private-chat-candidate') {
            const candidate = signal.payload?.candidate;

            if (!candidate) return;

            if (!peer || !peer.pc.remoteDescription) {
                const candidates =
                    state.privateChatCandidates.get(from) ?? [];

                candidates.push(candidate);
                state.privateChatCandidates.set(from, candidates);
            } else {
                await peer.pc.addIceCandidate(candidate);
            }
        }

    } catch (error) {
        closePrivateChatPeer(from);

        showToast(
            `Signaling chat pribadi gagal: ${error.message}`,
            true,
        );
    }
}

async function drainPrivateChatCandidates(userId, peer) {
    const candidates =
        state.privateChatCandidates.get(String(userId)) ?? [];

    state.privateChatCandidates.delete(String(userId));

    for (const candidate of candidates) {
        await peer.pc.addIceCandidate(candidate);
    }
}

async function sendPrivateChat(event) {
    event.preventDefault();

    const user = state.selectedPrivateUser;

    if (!user) return;

    const peer = state.privateChatPeers.get(user.id);

    if (!state.approvedPrivateUsers.has(String(user.id))) {
        el('#private-chat-status').textContent =
            'Menunggu persetujuan pengguna...';
        updatePrivateComposer();
        return;
    }

    if (peer?.channel?.readyState !== 'open') {
        updatePrivateComposer();
        showToast('Koneksi P2P belum siap. Tunggu sebentar.', true);
        return;
    }

    const input = el('#private-chat-input');
    const body = input.value.trim();

    if (!body) return;

    const message = {
        id: crypto.randomUUID(),
        user_id: state.user.id,
        user_name: state.user.name,
        body,
        created_at: new Date().toISOString(),
    };

    try {
        peer.channel.send(JSON.stringify({
            type: 'private.chat.message',
            message,
        }));

        if (!state.privateMessages.has(message.id)) {
            state.privateMessages.add(message.id);
            state.privateMessageHistory.push(message);
            state.privateMessageHistory =
                state.privateMessageHistory.slice(-100);

            renderPrivateMessage(message);
            savePrivateMessages();
        }

        input.value = '';
        syncChatActionButton('private');
        notifyPrivateTyping(false);
    } catch (error) {
        showToast(`Pesan pribadi gagal dikirim: ${error.message}`, true);
    }
}

function formatDuration(totalSeconds) {
    const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));

    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function capitalize(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function ensureMediaSupport() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        const error = new Error('Mikrofon dan kamera hanya bisa dipakai lewat HTTPS atau localhost.');
        error.name = 'InsecureContextError';
        throw error;
    }
}

function mediaErrorMessage(error, device) {
    if (error?.name === 'InsecureContextError') return error.message;

    if (['NotAllowedError', 'SecurityError'].includes(error?.name)) {
        return `Izin ${device} ditolak. Izinkan akses ${device} di pengaturan browser.`;
    }

    if (['NotFoundError', 'OverconstrainedError'].includes(error?.name)) {
        return `${capitalize(device)} tidak ditemukan di perangkat ini.`;
    }

    if (error?.name === 'NotReadableError') {
        return `${capitalize(device)} sedang dipakai aplikasi lain.`;
    }

    return `${capitalize(device)} tidak dapat diakses: ${error?.message ?? 'kesalahan tidak dikenal'}.`;
}

function stopMediaStream(stream) {
    for (const track of stream?.getTracks() ?? []) {
        track.stop();
    }
}

function bytesToBase64(bytes) {
    let binary = '';

    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }

    return btoa(binary);
}

function base64ToBytes(data) {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);

    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index);
    }

    return bytes;
}

function voiceNoteChannels(context, targetUserId) {
    if (context === 'room') {
        if (!state.room) {
            throw new Error('Kamu belum berada di room.');
        }

        const recipientIds = [...state.onlineUsers.keys()]
            .filter((userId) => userId !== String(state.user.id));

        if (!recipientIds.length) {
            throw new Error('Tidak ada pengguna online di room untuk menerima voice note.');
        }

        const channels = recipientIds.map((userId) => state.chatPeers.get(userId)?.channel);

        if (channels.some((channel) => channel?.readyState !== 'open')) {
            throw new Error('Koneksi P2P ke semua peserta belum siap. Coba lagi sebentar.');
        }

        return channels;
    }

    const channel = state.privateChatPeers.get(String(targetUserId))?.channel;

    if (!targetUserId || channel?.readyState !== 'open') {
        throw new Error('Koneksi chat pribadi belum siap.');
    }

    return [channel];
}

function renderVoiceRecorder(context, recording) {
    const form = el(context === 'room' ? '#chat-form' : '#private-chat-form');

    form.classList.toggle('is-recording', recording);
    el(`#${context}-voice-recorder`).hidden = !recording;
    el(`#${context}-voice-timer`).textContent = '0:00';

    if (recording) {
        el(`#${context}-voice-send`).focus();
    }
}

async function startVoiceRecording(context) {
    if (state.voiceRecorder || voiceRecorderStarting) return;

    const targetUserId = context === 'private'
        ? state.selectedPrivateUser?.id ?? null
        : null;

    try {
        voiceNoteChannels(context, targetUserId);
    } catch (error) {
        showToast(error.message, true);
        return;
    }

    if (!window.MediaRecorder) {
        showToast('Browser ini belum mendukung rekaman suara.', true);
        return;
    }

    voiceRecorderStarting = true;
    let stream;

    try {
        ensureMediaSupport();
        stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
        });
    } catch (error) {
        showToast(mediaErrorMessage(error, 'mikrofon'), true);
        return;
    } finally {
        voiceRecorderStarting = false;
    }

    const contextChanged = context === 'room'
        ? !state.room
        : state.selectedPrivateUser?.id !== targetUserId;

    if (state.voiceRecorder || contextChanged) {
        stopMediaStream(stream);
        return;
    }

    const mimeType = VOICE_NOTE_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
    let recorder;

    try {
        recorder = new MediaRecorder(stream, {
            ...(mimeType ? { mimeType } : {}),
            audioBitsPerSecond: 32000,
        });
    } catch (error) {
        stopMediaStream(stream);
        showToast(`Rekaman suara tidak dapat dimulai: ${error.message}`, true);
        return;
    }

    const session = {
        context,
        targetUserId,
        recorder,
        stream,
        chunks: [],
        startedAt: performance.now(),
        timer: null,
        stopping: false,
    };

    recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) session.chunks.push(event.data);
    });

    recorder.start();
    state.voiceRecorder = session;

    session.timer = window.setInterval(() => {
        const elapsed = (performance.now() - session.startedAt) / 1000;

        el(`#${context}-voice-timer`).textContent = formatDuration(elapsed);

        if (elapsed >= MAX_VOICE_NOTE_SECONDS) {
            void finishVoiceRecording(true);
        }
    }, 250);

    renderVoiceRecorder(context, true);
}

async function finishVoiceRecording(send) {
    const session = state.voiceRecorder;

    if (!session || session.stopping) return;

    session.stopping = true;
    window.clearInterval(session.timer);

    const duration = Math.min(
        (performance.now() - session.startedAt) / 1000,
        MAX_VOICE_NOTE_SECONDS,
    );

    if (session.recorder.state !== 'inactive') {
        await new Promise((resolve) => {
            session.recorder.addEventListener('stop', resolve, { once: true });
            session.recorder.stop();
        });
    }

    stopMediaStream(session.stream);
    state.voiceRecorder = null;
    renderVoiceRecorder(session.context, false);

    if (!send) return;

    if (duration < MIN_VOICE_NOTE_SECONDS) {
        showToast('Voice note terlalu pendek, minimal 1 detik.', true);
        return;
    }

    const blob = new Blob(session.chunks, {
        type: session.recorder.mimeType || session.chunks[0]?.type || 'audio/webm',
    });

    if (!blob.size) {
        showToast('Rekaman kosong. Periksa mikrofonmu lalu coba lagi.', true);
        return;
    }

    if (blob.size > MAX_VOICE_NOTE_SIZE) {
        showToast('Voice note terlalu besar untuk dikirim.', true);
        return;
    }

    await sendVoiceNote(session, blob, duration);
}

async function sendVoiceNote(session, blob, duration) {
    let channels;

    try {
        channels = voiceNoteChannels(session.context, session.targetUserId);
    } catch (error) {
        showToast(`Voice note belum terkirim: ${error.message}`, true);
        return;
    }

    const message = {
        id: crypto.randomUUID(),
        user_id: state.user.id,
        user_name: state.user.name,
        body: '',
        kind: 'voice',
        voice: {
            duration: Math.round(duration * 10) / 10,
            mime_type: blob.type.slice(0, 100),
            size: blob.size,
        },
        created_at: new Date().toISOString(),
    };

    const bytes = new Uint8Array(await blob.arrayBuffer());

    try {
        for (const channel of channels) {
            sendVoiceNoteFrames(channel, message, bytes);
        }
    } catch (error) {
        showToast(`Voice note gagal dikirim: ${error.message}`, true);
        return;
    }

    state.voiceNoteUrls.set(message.id, URL.createObjectURL(blob));

    if (session.context === 'room') {
        addChatMessage(message);
    } else {
        storeOwnPrivateMessage(message, session.targetUserId);
    }
}

function sendVoiceNoteFrames(channel, message, bytes) {
    channel.send(JSON.stringify({ type: 'voice.start', message }));

    for (let offset = 0; offset < bytes.length; offset += VOICE_NOTE_CHUNK_SIZE) {
        channel.send(JSON.stringify({
            type: 'voice.chunk',
            id: message.id,
            data: bytesToBase64(bytes.subarray(offset, offset + VOICE_NOTE_CHUNK_SIZE)),
        }));
    }

    channel.send(JSON.stringify({ type: 'voice.end', id: message.id }));
}

function storeOwnPrivateMessage(message, userId) {
    userId = String(userId);

    if (state.selectedPrivateUser?.id === userId) {
        if (state.privateMessages.has(message.id)) return;

        state.privateMessages.add(message.id);
        state.privateMessageHistory.push(message);

        state.privateMessageHistory =
            state.privateMessageHistory.slice(-100);

        renderPrivateMessage(message);
        savePrivateMessages();
        return;
    }

    const history = state.privateHistoryByUser.get(userId) ?? [];

    history.push(message);

    savePrivateConversation(userId, history);
}

function isValidVoiceNoteMessage(message, fromUserId) {
    const voice = message?.voice;

    return typeof message?.id === 'string'
        && /^[0-9a-f-]{36}$/i.test(message.id)
        && String(message.user_id) === fromUserId
        && typeof message.user_name === 'string'
        && message.user_name.length <= 40
        && typeof message.created_at === 'string'
        && message.kind === 'voice'
        && message.body === ''
        && typeof voice?.mime_type === 'string'
        && voice.mime_type.length <= 100
        && /^audio\/[a-z0-9.+-]+(;[\w=.,+ -]*)?$/i.test(voice.mime_type)
        && Number.isSafeInteger(voice.size)
        && voice.size > 0
        && voice.size <= MAX_VOICE_NOTE_SIZE
        && Number.isFinite(voice.duration)
        && voice.duration > 0
        && voice.duration <= MAX_VOICE_NOTE_SECONDS + 1;
}

function receiveVoiceNoteFrame(context, fromUserId, frame, deliver) {
    const prefix = `${context}:${fromUserId}:`;

    if (frame.type === 'voice.start') {
        const message = frame.message;

        if (!isValidVoiceNoteMessage(message, fromUserId)) return;

        const key = `${prefix}${message.id}`;
        const inProgress = [...state.incomingVoiceNotes.keys()]
            .filter((pendingKey) => pendingKey.startsWith(prefix))
            .length;

        if (
            inProgress >= 2
            || state.incomingVoiceNotes.has(key)
            || state.voiceNoteUrls.has(message.id)
        ) return;

        state.incomingVoiceNotes.set(key, { message, chunks: [], receivedBytes: 0 });
        return;
    }

    if (typeof frame.id !== 'string') return;

    const key = `${prefix}${frame.id}`;
    const incoming = state.incomingVoiceNotes.get(key);

    if (!incoming) return;

    if (frame.type === 'voice.chunk') {
        let bytes = null;

        if (
            typeof frame.data === 'string'
            && frame.data.length <= Math.ceil(VOICE_NOTE_CHUNK_SIZE / 3) * 4
        ) {
            try {
                bytes = base64ToBytes(frame.data);
            } catch {
                bytes = null;
            }
        }

        if (!bytes || incoming.receivedBytes + bytes.length > incoming.message.voice.size) {
            state.incomingVoiceNotes.delete(key);
            showToast('Voice note yang diterima rusak dan diabaikan.', true);
            return;
        }

        incoming.chunks.push(bytes);
        incoming.receivedBytes += bytes.length;
        return;
    }

    if (frame.type === 'voice.end') {
        state.incomingVoiceNotes.delete(key);

        if (incoming.receivedBytes !== incoming.message.voice.size) {
            showToast('Voice note yang diterima tidak lengkap.', true);
            return;
        }

        const blob = new Blob(incoming.chunks, { type: incoming.message.voice.mime_type });

        state.voiceNoteUrls.set(incoming.message.id, URL.createObjectURL(blob));
        deliver(incoming.message);
    }
}

function discardIncomingVoiceNotes(context, userId) {
    const prefix = `${context}:${userId}:`;

    for (const key of [...state.incomingVoiceNotes.keys()]) {
        if (key.startsWith(prefix)) state.incomingVoiceNotes.delete(key);
    }
}

function isImageMimeType(mimeType, fileName = '') {
    if (typeof mimeType === 'string' && mimeType.toLowerCase().startsWith('image/')) {
        return true;
    }
    return /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(String(fileName || ''));
}

function isVideoMimeType(mimeType, fileName = '') {
    if (typeof mimeType === 'string' && mimeType.toLowerCase().startsWith('video/')) {
        return true;
    }
    return /\.(mp4|webm|mov|m4v|ogv|mkv)$/i.test(String(fileName || ''));
}

function renderMessageContent(bubble, message) {
    if (message.kind === 'video') {
        bubble.classList.add('is-video');
        const url = state.chatImageUrls.get(String(message.id));
        if (!url) {
            const note = document.createElement('span');
            note.className = 'voice-unavailable';
            note.textContent = `Video ${message.video?.name || ''} · tidak tersedia lagi setelah halaman dimuat ulang`;
            bubble.append(note);
            return;
        }

        const video = document.createElement('video');
        video.className = 'chat-video-player';
        video.src = url;
        video.controls = true;
        video.playsInline = true;
        video.preload = 'metadata';
        bubble.append(video);
        return;
    }

    if (message.kind === 'image') {
        bubble.classList.add('is-image');
        const url = state.chatImageUrls.get(String(message.id));
        if (!url) {
            const note = document.createElement('span');
            note.className = 'voice-unavailable';
            note.textContent = `Foto ${message.image?.name || ''} · tidak tersedia lagi setelah halaman dimuat ulang`;
            bubble.append(note);
            return;
        }

        const link = document.createElement('a');
        link.className = 'chat-image-link';
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.title = 'Klik untuk lihat / unduh foto';

        const img = document.createElement('img');
        img.className = 'chat-image-img';
        img.src = url;
        img.alt = message.image?.name || 'Foto';
        link.append(img);
        bubble.append(link);
        return;
    }

    if (message.kind === 'sticker' && typeof message.sticker?.dataUrl === 'string' && message.sticker.dataUrl.startsWith('data:image/')) {
        bubble.classList.add('is-sticker');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chat-sticker-btn';
        btn.setAttribute('aria-label', 'Lihat stiker');
        const img = document.createElement('img');
        img.className = 'chat-sticker-img';
        img.src = message.sticker.dataUrl;
        img.alt = 'Stiker';
        btn.append(img);
        btn.addEventListener('click', () => {
            openStickerPreview({
                id: message.sticker.id || crypto.randomUUID(),
                dataUrl: message.sticker.dataUrl,
            });
        });
        bubble.append(btn);
        return;
    }

    if (message.kind !== 'voice') {
        bubble.textContent = message.body;
        return;
    }

    bubble.classList.add('is-voice');

    const url = state.voiceNoteUrls.get(String(message.id));

    if (!url) {
        const note = document.createElement('span');
        note.className = 'voice-unavailable';
        note.textContent = `Voice note ${formatDuration(message.voice?.duration)} · tidak tersedia lagi setelah halaman dimuat ulang`;
        bubble.append(note);
        return;
    }

    bubble.append(createVoiceNotePlayer(url, Number(message.voice?.duration) || 0));
}

function createVoiceNotePlayer(url, duration) {
    const player = document.createElement('div');
    player.className = 'voice-player';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'voice-play';

    const track = document.createElement('span');
    track.className = 'voice-track';

    const progress = document.createElement('span');
    progress.className = 'voice-progress';
    track.append(progress);

    const time = document.createElement('span');
    time.className = 'voice-time';
    time.textContent = formatDuration(duration);

    const audio = new Audio(url);
    audio.preload = 'metadata';

    const showPaused = () => {
        button.innerHTML = PLAY_ICON;
        button.setAttribute('aria-label', 'Putar voice note');
    };

    showPaused();

    audio.addEventListener('play', () => {
        button.innerHTML = PAUSE_ICON;
        button.setAttribute('aria-label', 'Jeda voice note');
    });

    audio.addEventListener('pause', showPaused);

    audio.addEventListener('timeupdate', () => {
        // Rekaman WebM dari MediaRecorder sering tidak punya durasi, jadi pakai durasi rekaman sebagai cadangan.
        const total = Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : duration;

        progress.style.width = `${total ? Math.min(100, (audio.currentTime / total) * 100) : 0}%`;
        time.textContent = formatDuration(audio.currentTime);
    });

    audio.addEventListener('ended', () => {
        progress.style.width = '0%';
        time.textContent = formatDuration(duration);
        showPaused();
    });

    button.addEventListener('click', () => {
        if (!audio.paused) {
            audio.pause();
            return;
        }

        if (activeVoiceAudio && activeVoiceAudio !== audio) {
            activeVoiceAudio.pause();
        }

        activeVoiceAudio = audio;
        audio.play().catch(() => {
            showToast('Browser ini tidak dapat memutar format voice note tersebut.', true);
        });
    });

    player.append(button, track, time);

    return player;
}

function renderCallButtons() {
    const available = Boolean(state.selectedPrivateUser) && !state.call;

    el('#private-voice-call').disabled = !available;
    el('#private-video-call').disabled = !available;
}

function createCallState({ id, kind, direction, status, peerId, peerName }) {
    return {
        id,
        kind,
        direction,
        status,
        peerId,
        peerName,
        pc: null,
        localStream: null,
        remoteStream: null,
        pendingCandidates: [],
        micMuted: false,
        cameraOff: false,
        remoteMicMuted: false,
        remoteCameraOff: false,
        unstable: false,
        timeoutTimer: null,
        durationTimer: null,
        connectedAt: null,
    };
}

function sendCallSignal(call, type, payload = {}) {
    if (!state.privateChannel) {
        return Promise.reject(new Error('Koneksi signaling belum tersedia.'));
    }

    return state.privateChannel.publish('signal', {
        scope: 'call',
        to: String(call.peerId),
        session: PRIVATE_SESSION_ID,
        to_session: state.privateOnlineUsers.get(String(call.peerId))?.session ?? null,
        type,
        payload: { ...payload, callId: call.id },
    });
}

function callDeviceLabel(kind) {
    return kind === 'video' ? 'kamera dan mikrofon' : 'mikrofon';
}

async function getCallMedia(kind) {
    ensureMediaSupport();

    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

    if (kind === 'audio') {
        return navigator.mediaDevices.getUserMedia({ audio });
    }

    try {
        return await navigator.mediaDevices.getUserMedia({
            audio,
            video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        });
    } catch (error) {
        if (!['NotFoundError', 'OverconstrainedError', 'NotReadableError'].includes(error?.name)) {
            throw error;
        }

        const stream = await navigator.mediaDevices.getUserMedia({ audio });
        showToast('Kamera tidak tersedia. Panggilan berjalan dengan suara saja.', true);

        return stream;
    }
}

function setCallTimeout(call, delay, message) {
    window.clearTimeout(call.timeoutTimer);
    call.timeoutTimer = window.setTimeout(() => {
        if (state.call === call && call.status !== 'active') {
            endCall(message, true, true);
        }
    }, delay);
}

async function startCall(kind) {
    const user = state.selectedPrivateUser;

    if (!user || state.call) return;

    if (!state.privateOnlineUsers.has(user.id)) {
        showToast(`${user.name} sedang offline.`, true);
        return;
    }

    const call = createCallState({
        id: crypto.randomUUID(),
        kind,
        direction: 'outgoing',
        status: 'preparing',
        peerId: user.id,
        peerName: user.name,
    });

    state.call = call;
    renderCallButtons();

    try {
        call.localStream = await getCallMedia(kind);
    } catch (error) {
        endCall(mediaErrorMessage(error, callDeviceLabel(kind)), false, true);
        return;
    }

    if (state.call !== call) {
        stopMediaStream(call.localStream);
        return;
    }

    call.status = 'calling';
    openCallDialog();

    try {
        await sendCallSignal(call, 'call-invite', { kind });
    } catch (error) {
        endCall(`Panggilan gagal dimulai: ${error.message}`, false, true);
        return;
    }

    setCallTimeout(call, CALL_RING_TIMEOUT, `${user.name} tidak menjawab.`);
}

async function acceptIncomingCall() {
    const call = state.call;

    if (!call || call.direction !== 'incoming' || call.status !== 'ringing') return;

    stopRingtone();
    window.clearTimeout(call.timeoutTimer);
    call.status = 'connecting';
    renderCallDialog();

    try {
        call.localStream = await getCallMedia(call.kind);
    } catch (error) {
        if (state.call === call) {
            void sendCallSignal(call, 'call-reject', { reason: 'media' }).catch(() => {});
            endCall(mediaErrorMessage(error, callDeviceLabel(call.kind)), false, true);
        }
        return;
    }

    if (state.call !== call) {
        stopMediaStream(call.localStream);
        return;
    }

    try {
        createCallPeer(call);
        await sendCallSignal(call, 'call-accept');
    } catch (error) {
        endCall(`Panggilan gagal tersambung: ${error.message}`, true, true);
        return;
    }

    renderCallDialog();
    setCallTimeout(call, 20 * 1000, 'Panggilan gagal tersambung. Coba lagi.');
}

function declineIncomingCall() {
    const call = state.call;

    if (!call || call.direction !== 'incoming' || call.status !== 'ringing') return;

    void sendCallSignal(call, 'call-reject').catch(() => {});
    endCall('Panggilan ditolak.');
}

function hangUpCall() {
    const call = state.call;

    if (!call) return;

    if (call.direction === 'incoming' && call.status === 'ringing') {
        declineIncomingCall();
        return;
    }

    const duration = call.connectedAt
        ? ` · ${formatDuration((Date.now() - call.connectedAt) / 1000)}`
        : '';

    endCall(call.connectedAt ? `Panggilan selesai${duration}.` : 'Panggilan dibatalkan.', true);
}

function endCall(message = null, notifyPeer = false, isError = false) {
    const call = state.call;

    if (!call) return;

    state.call = null;

    if (notifyPeer) {
        void sendCallSignal(call, 'call-end').catch(() => {});
    }

    window.clearTimeout(call.timeoutTimer);
    window.clearInterval(call.durationTimer);
    stopRingtone();
    call.pc?.close();
    stopMediaStream(call.localStream);

    el('#call-remote-video').srcObject = null;
    el('#call-local-video').srcObject = null;
    el('#call-remote-audio').srcObject = null;

    const dialog = el('#call-dialog');

    if (dialog.open) dialog.close();

    renderCallButtons();

    if (message) showToast(message, isError);
}

function createCallPeer(call) {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

    call.pc = pc;

    for (const track of call.localStream.getTracks()) {
        pc.addTrack(track, call.localStream);
    }

    if (
        call.kind === 'video'
        && call.direction === 'outgoing'
        && !call.localStream.getVideoTracks().length
    ) {
        pc.addTransceiver('video', { direction: 'recvonly' });
    }

    pc.addEventListener('icecandidate', (event) => {
        if (!event.candidate || state.call !== call) return;

        void sendCallSignal(call, 'call-candidate', {
            candidate: event.candidate.toJSON(),
        }).catch(() => {});
    });

    pc.addEventListener('track', (event) => {
        if (state.call !== call) return;

        const [stream] = event.streams;

        if (stream) {
            call.remoteStream = stream;
        } else {
            call.remoteStream ??= new MediaStream();
            call.remoteStream.addTrack(event.track);
        }

        for (const type of ['mute', 'unmute', 'ended']) {
            event.track.addEventListener(type, () => {
                if (state.call === call) renderCallDialog();
            });
        }

        attachRemoteStream(call);
        renderCallDialog();
    });

    pc.addEventListener('connectionstatechange', () => {
        if (state.call !== call) return;

        if (pc.connectionState === 'connected') {
            call.unstable = false;
            markCallConnected(call);
            renderCallDialog();
        } else if (pc.connectionState === 'disconnected') {
            call.unstable = true;
            renderCallDialog();
        } else if (pc.connectionState === 'failed') {
            endCall('Koneksi panggilan terputus.', true, true);
        }
    });

    return pc;
}

function attachRemoteStream(call) {
    const audio = el('#call-remote-audio');
    const video = el('#call-remote-video');

    if (audio.srcObject !== call.remoteStream) {
        audio.srcObject = call.remoteStream;
        void audio.play().catch(() => {});
    }

    if (call.kind === 'video' && video.srcObject !== call.remoteStream) {
        video.srcObject = call.remoteStream;
        void video.play().catch(() => {});
    }
}

function markCallConnected(call) {
    window.clearTimeout(call.timeoutTimer);

    if (call.connectedAt) return;

    call.status = 'active';
    call.connectedAt = Date.now();
    call.durationTimer = window.setInterval(() => {
        if (state.call === call) {
            el('#call-status').textContent = callStatusText(call);
        }
    }, 1000);
}

async function drainCallCandidates(call) {
    for (const candidate of call.pendingCandidates.splice(0)) {
        await call.pc.addIceCandidate(candidate);
    }
}

async function handleCallSignal(from, user, signal) {
    const payload = signal.payload ?? {};
    const callId = payload.callId;

    if (typeof callId !== 'string' || !/^[0-9a-f-]{36}$/i.test(callId)) return;

    if (signal.type === 'call-invite') {
        if (!['audio', 'video'].includes(payload.kind)) return;

        if (state.call) {
            if (state.call.id !== callId) {
                void sendCallSignal({ id: callId, peerId: from }, 'call-busy').catch(() => {});
            }
            return;
        }

        const call = createCallState({
            id: callId,
            kind: payload.kind,
            direction: 'incoming',
            status: 'ringing',
            peerId: from,
            peerName: user.name,
        });

        state.call = call;
        renderCallButtons();
        openCallDialog();
        startRingtone();
        navigator.vibrate?.([400, 200, 400]);

        call.timeoutTimer = window.setTimeout(() => {
            if (state.call === call && call.status === 'ringing') {
                endCall(`Panggilan tak terjawab dari ${call.peerName}.`);
            }
        }, CALL_RING_TIMEOUT + 5000);
        return;
    }

    const call = state.call;

    if (!call || call.id !== callId || call.peerId !== from) return;

    try {
        if (signal.type === 'call-busy' && call.status === 'calling') {
            endCall(`${call.peerName} sedang dalam panggilan lain.`);
        } else if (signal.type === 'call-reject' && call.status === 'calling') {
            endCall(payload.reason === 'media'
                ? `${call.peerName} tidak dapat memakai mikrofon atau kamera.`
                : `${call.peerName} menolak panggilan.`);
        } else if (signal.type === 'call-end') {
            endCall(call.status === 'ringing'
                ? `Panggilan tak terjawab dari ${call.peerName}.`
                : `${call.peerName} mengakhiri panggilan.`);
        } else if (
            signal.type === 'call-accept'
            && call.direction === 'outgoing'
            && call.status === 'calling'
        ) {
            call.status = 'connecting';
            renderCallDialog();

            const pc = createCallPeer(call);
            const offer = await pc.createOffer();

            await pc.setLocalDescription(offer);
            await sendCallSignal(call, 'call-offer', { description: pc.localDescription });
            setCallTimeout(call, 20 * 1000, 'Panggilan gagal tersambung. Coba lagi.');
        } else if (
            signal.type === 'call-offer'
            && call.direction === 'incoming'
            && call.pc
            && !call.pc.remoteDescription
        ) {
            await call.pc.setRemoteDescription(payload.description);
            await drainCallCandidates(call);

            const answer = await call.pc.createAnswer();

            await call.pc.setLocalDescription(answer);
            await sendCallSignal(call, 'call-answer', { description: call.pc.localDescription });
        } else if (
            signal.type === 'call-answer'
            && call.direction === 'outgoing'
            && call.pc
            && !call.pc.remoteDescription
        ) {
            await call.pc.setRemoteDescription(payload.description);
            await drainCallCandidates(call);
        } else if (signal.type === 'call-candidate' && payload.candidate) {
            if (call.pc?.remoteDescription) {
                await call.pc.addIceCandidate(payload.candidate);
            } else if (call.pendingCandidates.length < 100) {
                call.pendingCandidates.push(payload.candidate);
            }
        } else if (signal.type === 'call-media') {
            call.remoteMicMuted = payload.micMuted === true;
            call.remoteCameraOff = payload.cameraOff === true;
            renderCallDialog();
        }
    } catch (error) {
        if (state.call === call) {
            endCall(`Panggilan gagal tersambung: ${error.message}`, true, true);
        }
    }
}

function callStatusText(call) {
    const kindLabel = call.kind === 'video' ? 'Video call' : 'Panggilan suara';

    if (call.status === 'preparing') return 'Menyiapkan perangkat…';
    if (call.status === 'calling') return `${kindLabel} · Memanggil…`;
    if (call.status === 'ringing') return `${kindLabel} masuk`;
    if (call.status === 'connecting') return 'Menghubungkan…';
    if (call.unstable) return 'Koneksi tidak stabil, mencoba menyambung…';

    const parts = [formatDuration((Date.now() - call.connectedAt) / 1000)];

    if (call.remoteMicMuted) {
        parts.push(`mikrofon ${call.peerName} mati`);
    }

    return parts.join(' · ');
}

function openCallDialog() {
    const dialog = el('#call-dialog');

    renderCallDialog();

    if (!dialog.open) dialog.showModal();
}

function renderCallDialog() {
    const call = state.call;

    if (!call) return;

    const dialog = el('#call-dialog');
    const isVideo = call.kind === 'video';
    const hasLocalStream = Boolean(call.localStream);
    const localHasVideo = isVideo && (call.localStream?.getVideoTracks().length ?? 0) > 0;
    const remoteVideoTrack = call.remoteStream?.getVideoTracks()[0];
    const remoteShowsVideo = isVideo
        && call.status === 'active'
        && !call.remoteCameraOff
        && remoteVideoTrack?.readyState === 'live'
        && !remoteVideoTrack.muted;
    const isIncomingRing = call.direction === 'incoming' && call.status === 'ringing';

    dialog.classList.toggle('is-video', isVideo);
    dialog.classList.toggle('is-ringing', ['calling', 'ringing'].includes(call.status));
    dialog.classList.toggle('has-remote-video', remoteShowsVideo);

    el('#call-remote-video').hidden = !remoteShowsVideo;

    const localVideo = el('#call-local-video');

    if (localHasVideo && localVideo.srcObject !== call.localStream) {
        localVideo.srcObject = call.localStream;
        void localVideo.play().catch(() => {});
    }

    localVideo.hidden = !localHasVideo || call.cameraOff;

    el('#call-avatar').textContent = call.peerName.trim().charAt(0).toUpperCase() || '?';
    el('#call-peer-name').textContent = call.peerName;
    el('#call-status').textContent = callStatusText(call);
    el('#call-incoming-controls').hidden = !isIncomingRing;
    el('#call-active-controls').hidden = isIncomingRing;

    const mic = el('#call-toggle-mic');

    mic.disabled = !hasLocalStream;
    mic.setAttribute('aria-pressed', String(call.micMuted));
    mic.setAttribute('aria-label', call.micMuted ? 'Nyalakan mikrofon' : 'Matikan mikrofon');
    el('#call-mic-caption').textContent = call.micMuted ? 'Mikrofon mati' : 'Mikrofon';

    const camera = el('#call-toggle-camera');
    const cameraUnavailable = hasLocalStream && !localHasVideo;

    el('#call-camera-action').hidden = !isVideo;
    camera.disabled = !localHasVideo;
    camera.setAttribute('aria-pressed', String(call.cameraOff || cameraUnavailable));
    camera.setAttribute('aria-label', call.cameraOff ? 'Nyalakan kamera' : 'Matikan kamera');
    el('#call-camera-caption').textContent = cameraUnavailable
        ? 'Tanpa kamera'
        : call.cameraOff ? 'Kamera mati' : 'Kamera';
}

function sendCallMediaState(call) {
    void sendCallSignal(call, 'call-media', {
        micMuted: call.micMuted,
        cameraOff: call.cameraOff,
    }).catch(() => {});
}

function toggleCallMicrophone() {
    const call = state.call;

    if (!call?.localStream) return;

    call.micMuted = !call.micMuted;

    for (const track of call.localStream.getAudioTracks()) {
        track.enabled = !call.micMuted;
    }

    sendCallMediaState(call);
    renderCallDialog();
}

function toggleCallCamera() {
    const call = state.call;
    const videoTracks = call?.localStream?.getVideoTracks() ?? [];

    if (!videoTracks.length) return;

    call.cameraOff = !call.cameraOff;

    for (const track of videoTracks) {
        track.enabled = !call.cameraOff;
    }

    sendCallMediaState(call);
    renderCallDialog();
}

function startRingtone() {
    stopRingtone();

    const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;

    if (!AudioContextClass) return;

    try {
        const context = new AudioContextClass();

        const playRing = () => {
            const now = context.currentTime;

            for (const offset of [0, 0.4]) {
                const oscillator = context.createOscillator();
                const gain = context.createGain();

                oscillator.type = 'sine';
                oscillator.frequency.value = 740;
                gain.gain.setValueAtTime(0, now + offset);
                gain.gain.linearRampToValueAtTime(0.12, now + offset + 0.03);
                gain.gain.linearRampToValueAtTime(0, now + offset + 0.3);
                oscillator.connect(gain).connect(context.destination);
                oscillator.start(now + offset);
                oscillator.stop(now + offset + 0.32);
            }
        };

        void context.resume().catch(() => {});
        playRing();
        ringtone = { context, timer: window.setInterval(playRing, 2200) };
    } catch {
        ringtone = null;
    }
}

function stopRingtone() {
    if (!ringtone) return;

    window.clearInterval(ringtone.timer);
    void ringtone.context.close().catch(() => {});
    ringtone = null;
}

function showToast(message, isError = false) {
    const toast = el('#toast');
    toast.textContent = message;
    toast.classList.toggle('is-error', isError);
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 3600);
}

function initializeApp() {
    purgeLegacyPrivateHistory();
    loadUnreadCounts();
    loadPrivateConnectionHistory();
    el('#top-user').textContent = state.user.name;
    updatePrivateComposer();
    void loadRecentRooms();
    void loadPublicIp();
    state.privateConnectionHeartbeatTimer = window.setInterval(
        refreshPrivateConnectionHeartbeat,
        PRIVATE_CONNECTION_HEARTBEAT_MS,
    );
    if (inviteCode) {
        el('#room-code').value = inviteProof ? `${inviteCode}.${inviteProof}` : inviteCode;
        void joinRoom({
        id: inviteCode,
        proof: inviteProof,
        name: inviteRoomName
    });

    inviteCode = null;
    inviteProof = null;
    inviteRoomName = null;
    } else {
        restoreLastPrivateChat();
    }

    if (!localStorageAvailable) {
        showToast('Penyimpanan lokal browser tidak tersedia; identitas dan room terakhir tidak tersimpan.', true);
    }
}

function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '-';
    if (bytes < 1024) return `${bytes} B`;
    const units = ['KB', 'MB', 'GB'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

function formatTime(value) {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? ''
        : new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' }).format(date);
}

function readRecentRooms() {
    if (!localStorageAvailable) return [];

    let rooms;
    try {
        rooms = JSON.parse(window.localStorage.getItem(LOCAL_ROOMS_KEY) ?? '[]');
    } catch (error) {
        localStorageAvailable = false;
        console.error('Gagal membaca daftar room terakhir.', error);
        showToast('Daftar room terakhir tidak dapat dibaca dari browser.', true);
        return [];
    }

    if (!Array.isArray(rooms)) return [];

    const now = Date.now();
    const validRooms = rooms.filter((room) => (
        /^[A-Z0-9]{12}$/.test(room?.id)
        && typeof room.name === 'string'
        && (room.proof == null || /^[a-f0-9]{32}$/i.test(room.proof))
    ));
    const expiredRoomIds = new Set();
    let changed = validRooms.length !== rooms.length;
    const activeRooms = validRooms.filter((room) => {
        if (room.historySince == null && room.emptySince != null) {
            room.historySince = room.emptySince;
            delete room.emptySince;
            changed = true;
        }

        if (room.historySince == null) return true;
        if (!Number.isFinite(room.historySince) || room.historySince > now) {
            delete room.historySince;
            changed = true;
            return true;
        }
        if (now - room.historySince >= RECENT_ROOM_HISTORY_RETENTION_MS) {
            expiredRoomIds.add(room.id);
            changed = true;
            return false;
        }
        return true;
    });

    if (changed) saveRecentRooms(activeRooms);
    for (const roomId of expiredRoomIds) {
        cancelRoomHistoryExpiry(roomId);
        try {
            window.localStorage.removeItem(localHistoryKey(roomId));
        } catch (error) {
            console.error('Gagal menghapus riwayat room yang sudah kedaluwarsa.', error);
            showToast('Riwayat room yang sudah kedaluwarsa tidak dapat dihapus.', true);
        }
        state.unreadCounts.room.delete(roomId);
    }
    if (expiredRoomIds.size) persistUnreadCounts();

    const retainedRooms = activeRooms.slice(0, 20);
    syncRoomHistoryExpiryTimers(retainedRooms);
    return retainedRooms;
}

function isRoomHistoryWithinRetention(room) {
    return Number.isFinite(room?.historySince)
        && Date.now() - room.historySince >= 0
        && Date.now() - room.historySince < RECENT_ROOM_HISTORY_RETENTION_MS;
}

function cancelRoomHistoryExpiry(roomId) {
    const timer = state.roomHistoryTimers.get(roomId);
    if (!timer) return;

    window.clearTimeout(timer.timeout);
    state.roomHistoryTimers.delete(roomId);
}

function scheduleRoomHistoryExpiry(room) {
    const existing = state.roomHistoryTimers.get(room.id);
    if (existing?.historySince === room.historySince) return;

    cancelRoomHistoryExpiry(room.id);
    const timeout = window.setTimeout(
        () => {
            state.roomHistoryTimers.delete(room.id);
            renderRecentRooms(readRecentRooms());
        },
        Math.max(0, room.historySince + RECENT_ROOM_HISTORY_RETENTION_MS - Date.now()),
    );
    state.roomHistoryTimers.set(room.id, { timeout, historySince: room.historySince });
}

function syncRoomHistoryExpiryTimers(rooms) {
    const historyRooms = rooms.filter((room) => isRoomHistoryWithinRetention(room));
    const pendingIds = new Set(historyRooms.map((room) => room.id));
    for (const roomId of state.roomHistoryTimers.keys()) {
        if (!pendingIds.has(roomId)) cancelRoomHistoryExpiry(roomId);
    }
    for (const room of historyRooms) scheduleRoomHistoryExpiry(room);
}

function saveRecentRooms(rooms) {
    try {
        window.localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(rooms.slice(0, 20)));
    } catch {
        localStorageAvailable = false;
        showToast('Daftar room tidak dapat disimpan di browser ini.', true);
    }
}

function rememberRoom(room) {
    const rooms = readRecentRooms().filter((recent) => recent.id !== room.id);
    cancelRoomHistoryExpiry(room.id);
    rooms.unshift({ id: room.id, name: room.name, proof: room.proof ?? null });
    saveRecentRooms(rooms);
    renderRecentRooms(rooms);
}

function moveRoomToHistory(roomId) {
    const rooms = readRecentRooms();
    const room = rooms.find((recent) => recent.id === roomId);
    if (!room) return;

    room.historySince = Date.now();
    saveRecentRooms(rooms);
    scheduleRoomHistoryExpiry(room);
    renderRecentRooms(rooms);
}

function removeRecentRoom(roomId) {
    const rooms = readRecentRooms().filter((room) => room.id !== roomId);
    cancelRoomHistoryExpiry(roomId);
    saveRecentRooms(rooms);
    renderRecentRooms(rooms);
    clearUnreadCount('room', roomId);
    try {
        window.localStorage.removeItem(localHistoryKey(roomId));
    } catch {
        showToast('Riwayat room tidak dapat dihapus dari browser ini.', true);
    }
}

function generateRoomCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    return [...bytes].map((byte) => alphabet[byte & 31]).join('');
}

function normalizeRoomName(value) {
    if (typeof value !== 'string') return null;

    const name = value.trim().replace(/\s+/g, ' ');

    if (!name || name.length > 40 || /[\u0000-\u001f\u007f]/.test(name)) {
        return null;
    }

    return name;
}

function suggestedRoomName() {
    const prefix = 'NonovShare';

    const highestNumber = readRecentRooms().reduce((highest, room) => {
        const match = room.name.match(/^NonovShare(\d+)$/i);

        return match
            ? Math.max(highest, Number(match[1]))
            : highest;
    }, 0);

    return `${prefix}${highestNumber + 1}`;
}

function updateRoomUrl(room) {
    const url = new URL(window.location.href);
    url.searchParams.set('room', room.id);
    if (room.proof) {
        url.searchParams.set('proof', room.proof);
    } else {
        url.searchParams.delete('proof');
    }
    url.searchParams.set('room_name', room.name);
    window.history.replaceState({}, '', url);
}

function loadRecentRooms() {
    renderRecentRooms(readRecentRooms());
}

function renderRecentRooms(rooms) {
    const activeContainer = el('#recent-rooms');
    const historyContainer = el('#room-history');
    const activeRooms = rooms.filter((room) => room.historySince == null);
    const historyRooms = rooms.filter((room) => room.historySince != null);

    activeContainer.replaceChildren();
    historyContainer.replaceChildren();
    el('#room-count').textContent = String(activeRooms.length);
    el('#recent-room-history-count').textContent = String(historyRooms.length);

    if (!activeRooms.length) {
        const empty = document.createElement('p');
        empty.className = 'empty-note';
        empty.textContent = 'Room yang sedang kamu ikuti akan tampil di sini.';
        activeContainer.append(empty);
    }

    if (!historyRooms.length) {
        const empty = document.createElement('p');
        empty.className = 'empty-note';
        empty.textContent = 'Room yang kamu tinggalkan akan tampil di sini selama 5 menit.';
        historyContainer.append(empty);
    }

    const privateViewOpen = !el('#private-chat-panel').hidden;
    for (const room of rooms) {
        const isHistory = room.historySince != null;
        const container = isHistory ? historyContainer : activeContainer;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'recent-room-button';
        const isCurrentRoom = !privateViewOpen && state.room?.id === room.id;
        button.classList.toggle('is-selected', isCurrentRoom);
        if (isCurrentRoom) {
            button.setAttribute('aria-current', 'page');
        }
        button.addEventListener('click', () => void joinRoom(room));

        const icon = document.createElement('span');
        icon.className = 'recent-room-icon';
        icon.textContent = '▦';
        const copy = document.createElement('span');
        copy.className = 'recent-room-copy';
        const name = document.createElement('strong');
        name.textContent = room.name;
        const detail = document.createElement('small');
        detail.textContent = isHistory
            ? `Riwayat · hapus ${formatTime(room.historySince + RECENT_ROOM_HISTORY_RETENTION_MS)} · ${room.id}`
            : `Kode undangan · ${room.id}`;
        copy.append(name, detail);
        button.append(icon, copy);
        appendUnreadBadge(button, 'room', room.id);
        container.append(button);
    }
}

function renderNavigationSelection() {
    renderRecentRooms(readRecentRooms());
    renderPrivateOnlineUsers();
    renderPrivateConnectionHistory();
}

async function createRoom(event) {
    event.preventDefault();

    const name = normalizeRoomName(el('#room-name').value);

    if (!name) {
        showToast('Nama room wajib diisi dan maksimal 40 karakter.', true);
        el('#room-name').focus();
        return;
    }

    try {
        const id = generateRoomCode();

        const invitation = await requestRoomProof(id, name);

        const room = {
            id,
            name,
            proof: invitation.room_proof
        };

        rememberRoom(room);
        await openRoom(room, true);

        if (state.room?.id === room.id) {
            updateRoomUrl(room);
            el('#room-name').value = suggestedRoomName();
        }
    } catch (error) {
        showToast(error.message, true);
    }
}

async function requestRoomProof(roomId, roomName = null) {
    const body = {
        room_id: roomId,
    };

    if (roomName !== null) {
        body.room_name = roomName;
    }

    const invitation = await api('/api/rooms/invitation', {
        method: 'POST',
        body,
    });

    if (
        typeof invitation.room_proof !== 'string'
        || !/^[a-f0-9]{32}$/i.test(invitation.room_proof)
    ) {
        throw new Error('Bukti undangan room tidak valid.');
    }

    return invitation;
}

async function joinRoom(invitation) {
    const rawCode = typeof invitation === 'object' && invitation !== null
        ? String(invitation.id ?? '')
        : String(invitation ?? '').trim();
    const parts = rawCode.split('.');
    const roomCode = parts[0].toUpperCase();
    const savedRoom = readRecentRooms().find((recent) => recent.id === roomCode);
    const reopenEmptyRoom = isRoomHistoryWithinRetention(savedRoom);
    const proof = typeof invitation === 'object' && invitation !== null
        ? invitation.proof ?? null
        : parts[1] ?? null;
    if (!roomCode) return;
    if (!/^[A-Z0-9]{12}$/.test(roomCode)) {
        showToast('Kode room harus terdiri dari 12 huruf atau angka.', true);
        return;
    }
    if (proof !== null && (typeof proof !== 'string' || !/^[a-f0-9]{32}$/i.test(proof))) {
        showToast('Bukti undangan tidak valid.', true);
        return;
    }

    try {
        const serverInvitation = proof === null
            ? await requestRoomProof(roomCode)
            : null;

        const roomProof = proof?.toLowerCase()
            ?? serverInvitation.room_proof;

        const invitedName = typeof invitation === 'object' && invitation !== null
            ? normalizeRoomName(invitation.name)
            : null;

        const serverRoomName = normalizeRoomName(serverInvitation?.room_name);

        const room = {
            id: roomCode,
            name: serverRoomName
                ?? invitedName
                ?? savedRoom?.name
                ?? `NonovShare-${roomCode.slice(-4)}`,
            proof: roomProof,
            ...(reopenEmptyRoom ? { historySince: savedRoom.historySince } : {}),
        };
        if (!reopenEmptyRoom) rememberRoom(room);
        await openRoom(room, reopenEmptyRoom);
        if (state.room?.id === roomCode) updateRoomUrl(room);
    } catch (error) {
        showToast(error.message, true);
    }
}

async function openRoom(room, allowEmpty = false) {
    showPublicRoomView();

    if (state.room?.id === room.id && state.room?.proof === room.proof) {
        rememberRoom(room);
        clearUnreadCount('room', room.id);
        renderNavigationSelection();
        return;
    }
    if (state.room) await leaveRoom();

    state.room = room;
    clearUnreadCount('room', room.id);
    loadRoomConnectionHistory(room.id);
    renderNavigationSelection();
    state.onlineUsers.clear();
    state.messages.clear();
    state.messageHistory = [];
    state.pendingChatMessage = null;
    state.chatMessageSending = false;
    state.transfers.clear();
    state.transferProgress.clear();
    state.files.clear();
    state.pendingCandidates.clear();
    state.chatCandidates.clear();
    state.blockedNetworkPeers.clear();
    state.networkFingerprint = null;
    state.presenceEntered = false;
    state.pendingTransferRequest = null;
    state.chatPeers.clear();
    el('#recipient-select').replaceChildren();
    el('#room-empty').hidden = true;
    el('#active-room').hidden = false;
    el('#copy-invite').disabled = true;
    el('#show-qr').disabled = true;
    el('#active-room-name').textContent = room.name;
    el('#active-room-code').textContent = room.id;
    el('#chat-messages').replaceChildren();
    loadLocalMessages(room.id);
    renderOnlineUsers();
    renderTransfers();
    setRoomStatus('Memeriksa jaringan dan menyiapkan P2P…', false);

    try {
        await connectRealtime(room, allowEmpty);
        rememberRoom(room);
        await loadRecentRooms();
        el('#copy-invite').disabled = false;
        el('#show-qr').disabled = false;
    } catch (error) {
        if (error.status === 422) {
            await leaveRoom();
            removeRecentRoom(room.id);
            showToast(error.message, true);
            return;
        }
        if (error.status === 404) {
            const retainDuringHistoryGrace = isRoomHistoryWithinRetention(room);
            await leaveRoom();
            if (!retainDuringHistoryGrace) removeRecentRoom(room.id);
            showToast('Room tidak ditemukan atau jaringanmu berbeda dari pembuat room.', true);
            return;
        }
        setRoomStatus(`Realtime belum tersedia: ${error.message}`, false);
        showToast(error.message, true);
    }
}

function showPublicRoomView() {
    const privatePanel = el('#private-chat-panel');
    const activeRoom = el('#active-room');
    const roomEmpty = el('#room-empty');

    if (privatePanel) privatePanel.hidden = true;

    if (state.voiceRecorder?.context === 'private') {
        void finishVoiceRecording(false);
    }

    if (state.selectedPrivateUser) {
        forgetLastPrivateUser();
    }

    const hasRoom = Boolean(state.room);

    if (activeRoom) activeRoom.hidden = !hasRoom;
    if (roomEmpty) roomEmpty.hidden = hasRoom;

    state.selectedPrivateUser = null;
    state.privatePreviousView = null;
    renderNavigationSelection();
}

async function connectRealtime(room, allowEmpty) {
    if (!room.proof) {
        const error = new Error('Undangan room tidak lengkap. Gunakan tautan undangan atau kode lengkap ROOMID.PROOF.');
        error.status = 422;
        throw error;
    }

    const networkUrl = new URL(
        `/api/rooms/${encodeURIComponent(room.id)}/network`,
        window.location.origin,
    );
    if (room.proof) networkUrl.searchParams.set('proof', room.proof);
    const network = await api(networkUrl.toString());
    if (typeof network.network_fingerprint !== 'string' || network.network_fingerprint.length !== 64) {
        throw new Error('Fingerprint jaringan tidak valid.');
    }
    if (typeof network.client_ip !== 'string') {
        throw new Error('Alamat IP publik tidak valid.');
    }
    state.networkFingerprint = network.network_fingerprint;
    state.publicIp = network.client_ip;
    el('#public-ip').textContent = `IP publik kamu: ${state.publicIp}`;
    const tokenUrl = new URL(
        `/api/rooms/${encodeURIComponent(room.id)}/ably-token`,
        window.location.origin,
    );
    tokenUrl.searchParams.set('client_id', state.user.id);
    if (room.proof) tokenUrl.searchParams.set('room_proof', room.proof);
    const client = createClient({
        authUrl: tokenUrl.toString(),
        authMethod: 'GET',
        autoConnect: true,
    });
    const channelName = `p2p:room:${room.id}${room.proof ? `:${room.proof}` : ''}`;
    const channel = client.channels.get(channelName);
    state.ably = client;
    state.channel = channel;

    client.connection.on((change) => {
        if (change.current === 'connected') {
            el('#room-status').hidden = true;
        } else if (['failed', 'suspended', 'closed'].includes(change.current)) {
            setRoomStatus('Signaling terputus. Koneksi P2P baru mungkin tidak dapat dibuat.', false);
        }
    });

    await channel.attach();
    await Promise.all([
        channel.subscribe('signal', (message) => void handleSignal(message)),
        channel.presence.subscribe((member) => handlePresence(member)),
    ]);

    const existingMembers = await channel.presence.get();
    if (!allowEmpty && !hasOtherSameNetworkMember(existingMembers)) {
        const error = new Error('Room tidak ditemukan atau jaringanmu berbeda dari pembuat room.');
        error.status = 404;
        throw error;
    }
    for (const member of existingMembers) handlePresence(member);
    await channel.presence.enter({
        name: state.user.name,
        session: PRIVATE_SESSION_ID,
    });
    state.presenceEntered = true;
    const members = await channel.presence.get();
    if (!allowEmpty && !hasOtherSameNetworkMember(members)) {
        const error = new Error('Room tidak ditemukan atau jaringanmu berbeda dari pembuat room.');
        error.status = 404;
        throw error;
    }
    for (const member of members) handlePresence(member);
}

function hasOtherSameNetworkMember(members) {
    return members.some((member) => {
        const identity = parseRoomClientId(member.clientId);
        return identity
            && identity.userId !== String(state.user.id)
            && identity.fingerprint === state.networkFingerprint;
    });
}

function setRoomStatus(message, connected) {
    const status = el('#room-status');
    status.hidden = false;
    status.classList.toggle('is-connected', connected);
    status.lastElementChild.textContent = message;
}

function parseRoomClientId(clientId) {
    const match = /^([0-9a-f-]{36}):([a-f0-9]{64})(?::([A-Za-z0-9_-]+))?$/i.exec(String(clientId ?? ''));
    if (!match) return null;

    try {
        let ipAddress = null;
        if (match[3]) {
            const encodedIp = match[3].replace(/-/g, '+').replace(/_/g, '/');
            ipAddress = atob(encodedIp.padEnd(Math.ceil(encodedIp.length / 4) * 4, '='));
            if (!/^[0-9a-f:.]+$/i.test(ipAddress)) return null;
        }
        return {
            userId: match[1],
            fingerprint: match[2].toLowerCase(),
            ipAddress,
        };
    } catch {
        return null;
    }
}

function handlePresence(member) {
    if (!member?.clientId) return;
    const identity = parseRoomClientId(member.clientId);
    if (!identity) return;
    const clientId = identity.userId;

    const known = state.onlineUsers.get(clientId);
    const memberSession = typeof member.data?.session === 'string'
        ? member.data.session
        : null;

    if (member.action === 'leave' || member.action === 'absent') {
        if (identity.fingerprint !== state.networkFingerprint) return;
        if (
            known?.session
            && memberSession !== known.session
        ) return;

        const disconnectedAt = Date.now();
        const removeUser = () => {
            const current = state.onlineUsers.get(clientId);
            if (
                current?.session
                && memberSession !== current.session
            ) return;
            if (!current && clientId === String(state.user.id)) return;

            state.onlineUsers.delete(clientId);
            state.blockedNetworkPeers.delete(clientId);
            rememberRoomConnectionOffline(current ?? {
                id: clientId,
                name: member.data?.name || `Pengguna ${clientId}`,
                session: memberSession,
            }, disconnectedAt);
            if (current) closeChatPeer(clientId);
            renderOnlineUsers();
        };

        removeUser();

        return;
    }

    if (identity.fingerprint !== state.networkFingerprint) {
        state.onlineUsers.delete(clientId);
        closeChatPeer(clientId);
        if (!state.blockedNetworkPeers.has(clientId)) {
            state.blockedNetworkPeers.add(clientId);
            showToast(`${member.data?.name || 'Pengguna'} memakai IP publik berbeda; koneksi room dibatasi.`, true);
        }
    } else {
        const hadConnectionHistory = state.roomConnectionHistory.has(clientId);
        forgetRoomConnectionHistory(clientId);
        if (
            known?.session
            && memberSession
            && memberSession !== known.session
        ) {
            closeChatPeer(clientId);
        }

        const user = {
            id: clientId,
            name: member.data?.name || `Pengguna ${clientId}`,
            ipAddress: identity.ipAddress,
            session: memberSession ?? known?.session ?? null,
        };
        state.blockedNetworkPeers.delete(clientId);
        state.onlineUsers.set(clientId, user);
        const peer = state.chatPeers.get(clientId);
        if (peer) peer.user = user;
        if (isValidUsername(member.data?.name)) {
            updateRoomMessageAuthor(clientId, user.name);
        }

        if (hadConnectionHistory) {
            void publishRoomConnectionHistory('online', { userId: clientId });
        }
        if (member.action === 'enter' && clientId !== String(state.user.id)) {
            const entries = [...state.roomConnectionHistory.values()]
                .filter((record) => Date.now() - record.disconnectedAt < ROOM_HISTORY_RETENTION_MS)
                .slice(0, 100);
            void publishRoomConnectionHistory('snapshot', { entries });
        }

        if (
            state.presenceEntered
            && clientId !== String(state.user.id)
            && String(state.user.id) < clientId
        ) {
            void startChatOffer(user);
        }
    }

    renderOnlineUsers();
}

function chatSignalId() {
    return `chat:${state.room?.id ?? ''}`;
}

function makeChatPeer(user, initiator) {
    const userId = String(user.id);
    const existing = state.chatPeers.get(userId);
    if (existing) return existing;

    const peer = {
        user,
        pc: new RTCPeerConnection({ iceServers: ICE_SERVERS }),
        channel: null,
        initiator,
        offering: false,
    };
    state.chatPeers.set(userId, peer);

    peer.pc.addEventListener('icecandidate', (event) => {
        if (event.candidate) {
            void sendSignal({ id: chatSignalId() }, userId, 'chat-candidate', {
                candidate: event.candidate.toJSON(),
            }).catch((error) => showToast(error.message, true));
        }
    });
    peer.pc.addEventListener('datachannel', (event) => {
        if (event.channel.label === 'room-chat') bindChatChannel(userId, event.channel);
    });
    peer.pc.addEventListener('connectionstatechange', () => {
        if (peer.pc.connectionState === 'failed') {
            closeChatPeer(userId);
            showToast(`Koneksi P2P ke ${user.name} gagal.`, true);
        }
    });

    if (initiator) {
        bindChatChannel(userId, peer.pc.createDataChannel('room-chat', { ordered: true }));
    }

    return peer;
}

function bindChatChannel(userId, channel) {
    const peer = state.chatPeers.get(String(userId));
    if (!peer || channel.label !== 'room-chat') return;
    peer.channel = channel;
    channel.addEventListener('message', (event) => {
        void handlePeerMessage(String(userId), event.data);
    });
    channel.addEventListener('open', () => {
        el('#room-status').hidden = true;
        updateFileButton();
        void flushPendingChatMessage();
    });
    channel.addEventListener('error', () => showToast('Koneksi pesan P2P mengalami error.', true));
    channel.addEventListener('close', updateFileButton);
}

function closeChatPeer(userId) {
    const peer = state.chatPeers.get(String(userId));
    if (!peer) return;
    peer.channel?.close();
    peer.pc.close();
    state.chatPeers.delete(String(userId));
    state.chatCandidates.delete(String(userId));
    discardIncomingVoiceNotes('room', userId);
    updateFileButton();
}

async function startChatOffer(user) {
    const peer = makeChatPeer(user, true);
    if (!peer.initiator || peer.offering || peer.pc.localDescription) return;
    peer.offering = true;

    try {
        const offer = await peer.pc.createOffer();
        await peer.pc.setLocalDescription(offer);
        await sendSignal({ id: chatSignalId() }, user.id, 'chat-offer', {
            description: peer.pc.localDescription,
        });
    } catch (error) {
        closeChatPeer(user.id);
        showToast(`Tidak dapat memulai P2P ke ${user.name}: ${error.message}`, true);
    }
}

async function handleChatSignal(from, signal) {
    const user = state.onlineUsers.get(from);
    if (!user || signal.to !== String(state.user.id) || from === String(state.user.id)) return;

    let peer = state.chatPeers.get(from);
    if (signal.type === 'chat-offer') {
        if (from >= String(state.user.id)) return;
        if (peer?.pc.remoteDescription) return;
        peer = makeChatPeer(user, false);
        await peer.pc.setRemoteDescription(signal.payload.description);
        await drainChatCandidates(from, peer);
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        await sendSignal({ id: chatSignalId() }, from, 'chat-answer', {
            description: peer.pc.localDescription,
        });
    } else if (signal.type === 'chat-answer') {
        if (!peer?.initiator || peer.pc.remoteDescription) return;
        await peer.pc.setRemoteDescription(signal.payload.description);
        await drainChatCandidates(from, peer);
    } else if (signal.type === 'chat-candidate') {
        const candidate = signal.payload?.candidate;
        if (!candidate) return;
        if (!peer || !peer.pc.remoteDescription) {
            const candidates = state.chatCandidates.get(from) ?? [];
            candidates.push(candidate);
            state.chatCandidates.set(from, candidates);
        } else {
            await peer.pc.addIceCandidate(candidate);
        }
    }
}

async function drainChatCandidates(userId, peer) {
    const candidates = state.chatCandidates.get(String(userId)) ?? [];
    state.chatCandidates.delete(String(userId));
    for (const candidate of candidates) {
        await peer.pc.addIceCandidate(candidate);
    }
}

async function handlePeerMessage(fromUserId, rawData) {
    let frame;
    try {
        frame = JSON.parse(rawData);
    } catch {
        showToast('Data P2P tidak valid dan diabaikan.', true);
        return;
    }

    if (frame.type === 'chat.message') {
        const message = frame.message;
        if (
            !message?.id
            || String(message.user_id) !== fromUserId
            || typeof message.user_name !== 'string'
            || typeof message.body !== 'string'
            || message.body.length > 2000
        ) return;
        setRoomPeerTyping(fromUserId, false);
        addChatMessage(message);
        return;
    }

    if (frame.type === 'chat.typing') {
        setRoomPeerTyping(fromUserId, Boolean(frame.isTyping));
        return;
    }

    if (frame.type?.startsWith('voice.')) {
        receiveVoiceNoteFrame('room', fromUserId, frame, addChatMessage);
        return;
    }

    if (frame.type === 'transfer.request') {
        const transfer = frame.transfer;
        if (
            transfer?.room_id !== state.room?.id
            || String(transfer.sender_id) !== fromUserId
            || String(transfer.receiver_id) !== String(state.user.id)
            || typeof transfer.file_name !== 'string'
            || transfer.file_name.length < 1
            || transfer.file_name.length > 255
            || typeof transfer.mime_type !== 'string'
            || !Number.isSafeInteger(transfer.file_size)
            || transfer.file_size < 1
            || transfer.file_size > MAX_FILE_SIZE
        ) return;
        receiveTransferRequest(transfer);
        return;
    }

    if (frame.type === 'transfer.update') {
        const transfer = frame.transfer;
        const current = state.transfers.get(transfer?.id);
        if (
            !current
            || (String(current.sender_id) !== fromUserId && String(current.receiver_id) !== fromUserId)
            || String(current.sender_id) !== String(transfer.sender_id)
            || String(current.receiver_id) !== String(transfer.receiver_id)
            || !['accepted', 'declined', 'cancelled', 'failed', 'completed'].includes(transfer.status)
        ) return;
        receiveTransferUpdate(transfer);
    }
}

function renderOnlineUsers() {
    const container = el('#online-members');
    container.replaceChildren();

    const users = [...state.onlineUsers.values()]
        .sort((left, right) => left.name.localeCompare(right.name));
    el('#online-count').textContent = String(users.length);

    if (!users.length) {
        const empty = document.createElement('p');
        empty.className = 'empty-note';
        empty.textContent = 'Menunggu pengguna bergabung…';
        container.append(empty);
    }

    const select = el('#recipient-select');
    const selected = new Set([...select.selectedOptions].map((option) => option.value));
    select.replaceChildren();

    for (const user of users) {
        const row = document.createElement('div');
        row.className = 'member-row';
        const avatar = document.createElement('span');
        avatar.className = `avatar${user.id === String(state.user.id) ? ' is-self' : ''}`;
        avatar.textContent = user.name.trim().charAt(0).toUpperCase() || '?';
        const copy = document.createElement('span');
        copy.className = 'member-copy';
        const name = document.createElement('strong');
        name.textContent = user.name;
        const role = document.createElement('small');
        role.textContent = user.id === String(state.user.id) ? 'Kamu · online' : 'Online';
        const ipAddress = document.createElement('small');
        ipAddress.className = 'member-ip';
        ipAddress.textContent = `IP publik · ${user.ipAddress ?? 'belum tersedia'}`;
        copy.append(name, role, ipAddress);
        row.append(avatar, copy);
        container.append(row);

        if (user.id !== String(state.user.id)) {
            const option = new Option(user.name, user.id);
            option.selected = selected.has(user.id);
            select.add(option);
        }
    }
    updateRecipientSelectionControls();
    updateFileButton();
    renderRoomConnectionHistory();
}

function renderRoomConnectionHistory() {
    const container = el('#room-connection-history');
    const count = el('#room-history-count');
    if (!container || !count) return;

    const users = [...state.roomConnectionHistory.values()]
        .sort((left, right) => right.disconnectedAt - left.disconnectedAt);
    count.textContent = String(users.length);
    container.replaceChildren();

    if (!users.length) {
        const empty = document.createElement('p');
        empty.className = 'empty-note';
        empty.textContent = 'Belum ada riwayat koneksi.';
        container.append(empty);
        return;
    }

    for (const user of users) {
        const row = document.createElement('div');
        row.className = 'member-row';

        const avatar = document.createElement('span');
        avatar.className = 'avatar';
        avatar.textContent = user.name.trim().charAt(0).toUpperCase() || '?';

        const copy = document.createElement('span');
        copy.className = 'member-copy';

        const name = document.createElement('strong');
        name.textContent = user.name;

        const status = document.createElement('small');
        status.textContent = 'Offline · dihapus setelah 5 menit';

        copy.append(name, status);
        row.append(avatar, copy);
        container.append(row);
    }
}

function updateRecipientSelectionControls() {
    const select = el('#recipient-select');
    const button = el('#select-all-recipients');
    const count = el('#recipient-count');

    const selectedCount = select.selectedOptions.length;
    const totalCount = select.options.length;

    button.disabled = totalCount === 0;
    button.textContent = totalCount > 0
        && selectedCount === totalCount
        ? 'Batalkan pilihan'
        : 'Pilih semua';

    count.textContent =
        `${selectedCount} dari ${totalCount} dipilih`;
}

function toggleAllRecipients() {
    const select = el('#recipient-select');

    const shouldSelectAll =
        [...select.options].some(option => !option.selected);

    for (const option of select.options) {
        option.selected = shouldSelectAll;
    }

    state.pendingTransferRequest = null;

    updateRecipientSelectionControls();
    updateFileButton();
}

function addChatMessage(message, countUnread = true) {
    if (
        !message?.id
        || typeof message.body !== 'string'
        || state.messages.has(String(message.id))
    ) return;
    const own = String(message.user_id) === String(state.user.id);
    if (countUnread && !own) countIncomingMessage('room', state.room?.id);

    state.messages.add(String(message.id));
    state.messageHistory.push(message);
    state.messageHistory = state.messageHistory.slice(-100);
    const list = el('#chat-messages');
    list.querySelector('.chat-empty')?.remove();

    const row = document.createElement('article');
    row.className = `chat-message${own ? ' is-own' : ''}`;
    row.dataset.userId = String(message.user_id);
    const meta = document.createElement('div');
    meta.className = 'message-meta';
    const name = document.createElement('strong');
    name.textContent = own ? 'Kamu' : (message.user_name || 'Pengguna room');
    const time = document.createElement('span');
    time.textContent = formatTime(message.created_at);
    meta.append(name, time);
    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';
    renderMessageContent(bubble, message);
    row.append(meta, bubble);
    list.append(row);
    list.scrollTop = list.scrollHeight;
    saveLocalMessages();
}

function localHistoryKey(roomId = state.room?.id) {
    return `sharing-chat:${roomId}:${state.user.id}`;
}

function loadLocalMessages(roomId) {
    try {
        const messages = JSON.parse(window.localStorage.getItem(localHistoryKey(roomId)) ?? '[]');
        if (Array.isArray(messages)) {
            for (const message of messages.slice(-100)) addChatMessage(message, false);
        }
    } catch {
        showToast('Riwayat lokal browser tidak dapat dibaca.', true);
    }
}

function saveLocalMessages() {
    if (!state.room) return;
    try {
        window.localStorage.setItem(localHistoryKey(), JSON.stringify(state.messageHistory));
    } catch {
        showToast('Riwayat pesan tidak dapat disimpan di browser ini.', true);
    }
}

async function sendChat(event) {
    event.preventDefault();
    if (!state.room) return;
    const input = el('#chat-input');
    const body = input.value.trim();
    if (!body) return;

    const recipientIds = [...state.onlineUsers.keys()]
        .filter((userId) => userId !== String(state.user.id));
    if (!recipientIds.length) {
        showToast('Tidak ada pengguna online satu IP publik untuk menerima pesan.', true);
        return;
    }

    if (state.pendingChatMessage && state.pendingChatMessage.body !== body) {
        showToast('Pesan sebelumnya masih menunggu koneksi P2P. Kirim pesan itu terlebih dahulu.', true);
        return;
    }

    if (!state.pendingChatMessage) {
        const message = {
            id: crypto.randomUUID(),
            user_id: state.user.id,
            user_name: state.user.name,
            body,
            created_at: new Date().toISOString(),
        };
        state.pendingChatMessage = { body, message };
    }

    if (!await flushPendingChatMessage()) {
        showToast('Koneksi P2P sedang disiapkan; pesan akan dikirim otomatis saat semua pengguna siap.');
    }
}

async function flushPendingChatMessage() {
    const pending = state.pendingChatMessage;
    if (!pending || state.chatMessageSending || !state.room) return false;

    const recipientIds = [...state.onlineUsers.keys()]
        .filter((userId) => userId !== String(state.user.id));
    if (!recipientIds.length) return false;

    const recipients = recipientIds.map((userId) => state.chatPeers.get(userId));
    if (recipients.some((peer) => peer?.channel?.readyState !== 'open')) return false;

    state.chatMessageSending = true;
    try {
        const frame = JSON.stringify({ type: 'chat.message', message: pending.message });
        for (const peer of recipients) peer.channel.send(frame);
        addChatMessage(pending.message);
        state.pendingChatMessage = null;
        if (el('#chat-input').value.trim() === pending.body) {
            el('#chat-input').value = '';
            syncChatActionButton('room');
            notifyRoomTyping(false);
        }
        return true;
    } catch (error) {
        showToast(`Pesan belum terkirim: ${error.message}. Pesan akan dicoba lagi saat koneksi siap.`, true);
        return false;
    } finally {
        state.chatMessageSending = false;
    }
}

function handleRoomFilePicked(file) {
    if (!file) return;
    if (file.size > MAX_FILE_SIZE) {
        state.selectedFile = null;
        if (el('#file-input')) el('#file-input').value = '';
        showToast('Ukuran file melebihi batas 100 MB.', true);
        return;
    }

    state.selectedFile = file;
    state.pendingTransferRequest = null;
    el('#selected-file-name').textContent = file.name;
    el('#selected-file-size').textContent = `${formatBytes(file.size)}${file.type ? ` · ${file.type}` : ''}`;

    const select = el('#recipient-select');
    if (select && ![...select.selectedOptions].length && select.options.length) {
        for (const option of select.options) {
            option.selected = true;
        }
    }

    updateFileButton();
    const dialog = el('#send-file-dialog');
    if (dialog && !dialog.open) {
        dialog.showModal();
    }
}

function onFileSelection(event) {
    const file = event.currentTarget.files?.[0] ?? null;
    if (!file) {
        state.selectedFile = null;
        el('#selected-file-name').textContent = 'Pilih file untuk dikirim';
        el('#selected-file-size').textContent = 'File akan dikirim langsung ke browser penerima.';
        updateFileButton();
        return;
    }
    handleRoomFilePicked(file);
}

function updateFileButton() {
    const recipientIds = [...el('#recipient-select').selectedOptions].map((option) => option.value);
    const hasRecipients = recipientIds.length > 0;
    const allConnected = hasRecipients && recipientIds.every((userId) => (
        state.chatPeers.get(userId)?.channel?.readyState === 'open'
    ));
    el('#send-file-button').disabled = !state.selectedFile || !allConnected || state.transferSubmitting;
    el('#recipient-status').textContent = !hasRecipients
    ? 'Pilih satu orang, beberapa orang, atau pilih semua. Setiap penerima harus menerima atau menolak file.'
    : allConnected
        ? `${recipientIds.length} penerima siap. Masing-masing akan diminta menerima atau menolak file.`
        : 'Menyiapkan koneksi P2P ke penerima yang dipilih...';
    updateRecipientSelectionControls();
}

async function requestFileTransfer(event) {
    event.preventDefault();
    if (!state.room || !state.selectedFile) return;

    const selectedRecipientIds = [...el('#recipient-select').selectedOptions]
        .map((option) => option.value)
        .filter(Boolean);
    if (!selectedRecipientIds.length) {
        showToast('Pilih pengguna online terlebih dahulu.', true);
        return;
    }

    const file = state.selectedFile;
    const request = state.pendingTransferRequest ?? {
        file,
        transfers: selectedRecipientIds.map((receiverId) => {
            const recipient = state.onlineUsers.get(receiverId);
            return {
                id: crypto.randomUUID(),
                room_id: state.room.id,
                sender_id: state.user.id,
                sender_name: state.user.name,
                receiver_id: receiverId,
                receiver_name: recipient.name,
                file_name: file.name,
                mime_type: file.type || 'application/octet-stream',
                file_size: file.size,
                status: 'pending',
                created_at: new Date().toISOString(),
            };
        }),
    };
    const recipients = request.transfers
        .map((transfer) => state.chatPeers.get(String(transfer.receiver_id)));
    if (recipients.some((peer) => peer?.channel?.readyState !== 'open')) {
        showToast('Koneksi P2P sedang disiapkan. Tunggu sampai status koneksi siap sebelum mengirim.', true);
        return;
    }

    state.pendingTransferRequest = request;
    state.transferSubmitting = true;
    updateFileButton();

    try {
        for (let index = 0; index < request.transfers.length; index += 1) {
            const transfer = request.transfers[index];
            state.transfers.set(transfer.id, transfer);
            state.files.set(transfer.id, request.file);
            state.transferProgress.set(transfer.id, { percent: 0, direction: 'Mengirim' });
            recipients[index].channel.send(JSON.stringify({ type: 'transfer.request', transfer }));
        }
        renderTransfers();
        state.pendingTransferRequest = null;
        state.selectedFile = null;
        el('#file-input').value = '';
        el('#selected-file-name').textContent = 'Pilih file untuk dikirim';
        el('#selected-file-size').textContent = 'File akan dikirim langsung ke browser penerima.';
        el('#send-file-dialog')?.close();
    } catch (error) {
        showToast(`Permintaan P2P belum terkirim ke semua penerima: ${error.message}`, true);
    } finally {
        state.transferSubmitting = false;
        updateFileButton();
    }
}

function receiveTransferRequest(transfer) {
    if (
        !transfer?.id
        || String(transfer.receiver_id) !== String(state.user.id)
        || state.transfers.has(transfer.id)
    ) return;
    state.transfers.set(transfer.id, transfer);
    renderTransfers();
    showToast(`${transfer.sender_name} meminta mengirim ${transfer.file_name}.`);
}

const sentRoomImageFiles = new WeakSet();

function receiveTransferUpdate(transfer) {
    const current = state.transfers.get(transfer?.id);
    if (
        !current
        || String(current.sender_id) !== String(transfer.sender_id)
        || String(current.receiver_id) !== String(transfer.receiver_id)
    ) return;
    state.transfers.set(transfer.id, transfer);

    if (transfer.status === 'accepted' && String(transfer.sender_id) === String(state.user.id)) {
        const file = state.files.get(transfer.id);
        if (file && !state.peers.has(transfer.id)) {
            void startOffer(transfer, file);
        } else if (!state.peers.has(transfer.id)) {
            showToast(`Permintaan ${transfer.file_name} diterima, tetapi file perlu dipilih ulang.`, true);
        }
    }

    const isImage = isImageMimeType(transfer.mime_type, transfer.file_name);
    const isVideo = !isImage && isVideoMimeType(transfer.mime_type, transfer.file_name);
    if (transfer.status === 'completed' && String(transfer.sender_id) === String(state.user.id) && (isImage || isVideo)) {
        const file = state.files.get(transfer.id);
        if (file && !sentRoomImageFiles.has(file)) {
            sentRoomImageFiles.add(file);
            const mediaUrl = URL.createObjectURL(file);
            const message = {
                id: `${isVideo ? 'vid' : 'img'}-${transfer.id}`,
                user_id: state.user.id,
                user_name: state.user.name,
                body: `[${isVideo ? 'Video' : 'Foto'}] ${transfer.file_name}`,
                kind: isVideo ? 'video' : 'image',
                ...(isVideo
                    ? { video: { name: transfer.file_name } }
                    : { image: { name: transfer.file_name } }),
                created_at: new Date().toISOString(),
            };
            state.chatImageUrls.set(message.id, mediaUrl);
            addChatMessage(message);
        }
        state.transfers.delete(transfer.id);
        state.transferProgress.delete(transfer.id);
        state.files.delete(transfer.id);
        renderTransfers();
        closePeer(transfer.id);
        return;
    }

    renderTransfers();

    if (['declined', 'cancelled', 'failed', 'completed'].includes(transfer.status)) {
        closePeer(transfer.id);
    }
}

function statusLabel(transfer) {
    const progress = state.transferProgress.get(transfer.id);
    if (progress) return `${progress.direction} ${progress.percent}%`;
    return ({
        pending: String(transfer.receiver_id) === String(state.user.id) ? 'Perlu persetujuan' : 'Menunggu persetujuan',
        accepted: 'Membangun koneksi P2P',
        declined: 'Ditolak',
        cancelled: 'Dibatalkan',
        completed: 'Selesai',
        failed: 'Gagal',
    })[transfer.status] ?? transfer.status;
}

function renderTransfers() {
    const container = el('#transfers-list');
    container.replaceChildren();
    const transfers = [...state.transfers.values()];

    if (!transfers.length) {
        if (el('#transfer-section')) el('#transfer-section').hidden = true;
        return;
    }

    if (el('#transfer-section')) el('#transfer-section').hidden = false;

    for (const transfer of transfers) {
        const row = document.createElement('article');
        row.className = 'transfer-item';
        const main = document.createElement('div');
        main.className = 'transfer-main';
        const icon = document.createElement('span');
        icon.className = 'transfer-file-icon';
        icon.textContent = '↥';
        const copy = document.createElement('div');
        copy.className = 'transfer-copy';
        const fileName = document.createElement('strong');
        fileName.textContent = transfer.file_name;
        const isSender = String(transfer.sender_id) === String(state.user.id);
        const detail = document.createElement('small');
        detail.textContent = `${isSender ? 'Kepada' : 'Dari'} ${isSender ? transfer.receiver_name : transfer.sender_name} · ${formatBytes(transfer.file_size)}`;
        copy.append(fileName, detail);

        const progress = state.transferProgress.get(transfer.id);
        if (progress) {
            const bar = document.createElement('span');
            bar.className = 'transfer-progress';
            const fill = document.createElement('span');
            fill.style.width = `${progress.percent}%`;
            bar.append(fill);
            copy.append(bar);
        }
        main.append(icon, copy);

        const actions = document.createElement('div');
        actions.className = 'transfer-controls';
        const status = document.createElement('span');
        status.className = 'transfer-state';
        if (transfer.status === 'completed') status.classList.add('is-success');
        if (['declined', 'cancelled', 'failed'].includes(transfer.status)) status.classList.add('is-error');
        status.textContent = statusLabel(transfer);
        actions.append(status);

        if (transfer.status === 'pending' && String(transfer.receiver_id) === String(state.user.id)) {
            actions.append(
                actionButton('Terima', 'accept', transfer.id, true),
                actionButton('Tolak', 'decline', transfer.id, false),
            );
        } else if (['pending', 'accepted'].includes(transfer.status)) {
            actions.append(actionButton('Batalkan', 'cancel', transfer.id, false));
        }

        const download = state.transferProgress.get(transfer.id)?.downloadUrl;
        if (download) {
            const link = document.createElement('a');
            link.className = 'button button-outline button-small';
            link.href = download;
            link.download = state.transferProgress.get(transfer.id).downloadName;
            link.textContent = 'Unduh';
            actions.append(link);
        }

        row.append(main, actions);
        container.append(row);
    }
}

function actionButton(label, action, transferId, primary) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `button button-small ${primary ? 'button-primary' : 'button-outline'}`;
    button.textContent = label;
    button.addEventListener('click', () => void updateTransfer(transferId, action));
    return button;
}

function sendPeerMessage(userId, frame) {
    const channel = state.chatPeers.get(String(userId))?.channel;
    if (!channel || channel.readyState !== 'open') {
        throw new Error('Koneksi P2P ke pengguna terputus.');
    }
    channel.send(JSON.stringify(frame));
}

async function updateTransfer(transferId, action) {
    const transfer = state.transfers.get(transferId);
    if (!transfer) return;

    const isSender = String(transfer.sender_id) === String(state.user.id);
    const isReceiver = String(transfer.receiver_id) === String(state.user.id);
    const allowed = {
        accept: isReceiver && transfer.status === 'pending',
        decline: isReceiver && transfer.status === 'pending',
        cancel: (isSender || isReceiver) && ['pending', 'accepted'].includes(transfer.status),
        complete: (isSender || isReceiver) && transfer.status === 'accepted',
        fail: (isSender || isReceiver) && transfer.status === 'accepted',
    };
    const statuses = {
        accept: 'accepted',
        decline: 'declined',
        cancel: 'cancelled',
        complete: 'completed',
        fail: 'failed',
    };
    if (!allowed[action]) return;

    const updated = { ...transfer, status: statuses[action] };
    const peerId = isSender ? transfer.receiver_id : transfer.sender_id;
    try {
        sendPeerMessage(peerId, { type: 'transfer.update', transfer: updated });
    } catch (error) {
        showToast(error.message, true);
        return;
    }

    state.transfers.set(transferId, updated);
    renderTransfers();
    if (action === 'accept') showToast('Permintaan diterima. Menunggu koneksi langsung…');
    if (action === 'decline') showToast('Permintaan file ditolak.');
    if (['cancel', 'complete', 'fail'].includes(action)) closePeer(transferId);
}

function setTransferProgress(transferId, progress) {
    state.transferProgress.set(transferId, {
        ...state.transferProgress.get(transferId),
        ...progress,
    });
    renderTransfers();
}

function sendSignal(transfer, to, type, payload) {
    if (!state.channel) return Promise.reject(new Error('Channel realtime belum terhubung.'));
    return state.channel.publish('signal', {
        transfer_id: transfer.id,
        to: String(to),
        type,
        payload,
    });
}

function makePeer(transfer, initiator, file = null) {
    if (state.peers.has(transfer.id)) return state.peers.get(transfer.id);

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const peer = {
        pc,
        channel: null,
        transfer,
        initiator,
        file,
        chunks: [],
        receivedBytes: 0,
        receivingStarted: false,
        finished: false,
    };
    state.peers.set(transfer.id, peer);

    pc.addEventListener('icecandidate', (event) => {
        if (event.candidate) {
            void sendSignal(transfer, initiator ? transfer.receiver_id : transfer.sender_id, 'candidate', {
                candidate: event.candidate.toJSON(),
            }).catch((error) => showToast(error.message, true));
        }
    });

    pc.addEventListener('connectionstatechange', () => {
        if (pc.connectionState === 'connected') {
            setTransferProgress(transfer.id, { percent: 0, direction: initiator ? 'Mengirim' : 'Menerima' });
        } else if (pc.connectionState === 'failed') {
            void markTransferFailed(transfer.id, 'Koneksi P2P gagal.');
        }
    });

    if (initiator) {
        const channel = pc.createDataChannel('file', { ordered: true });
        bindDataChannel(peer, channel);
    } else {
        pc.addEventListener('datachannel', (event) => bindDataChannel(peer, event.channel));
    }

    return peer;
}

async function startOffer(transfer, file) {
    if (!file || state.peers.has(transfer.id)) return;
    const peer = makePeer(transfer, true, file);

    try {
        const offer = await peer.pc.createOffer();
        await peer.pc.setLocalDescription(offer);
        await sendSignal(transfer, transfer.receiver_id, 'offer', {
            description: peer.pc.localDescription,
        });
    } catch (error) {
        await markTransferFailed(transfer.id, `Tidak dapat membuat koneksi: ${error.message}`);
    }
}

async function handleSignal(message) {
    const signal = message?.data;
    const identity = parseRoomClientId(message?.clientId);
    const from = identity?.userId;
    const isRoomHistoryBroadcast = signal?.type === 'room-history-sync' && signal.to === '*';
    if (
        !signal
        || !identity
        || identity.fingerprint !== state.networkFingerprint
        || (signal.to !== String(state.user.id) && !isRoomHistoryBroadcast)
    ) return;

    if (signal.type === 'room-history-sync') {
        handleRoomConnectionHistorySignal(from, signal);
        return;
    }

    if (signal.transfer_id === chatSignalId()) {
        try {
            await handleChatSignal(from, signal);
        } catch (error) {
            closeChatPeer(from);
            showToast(`Signaling chat P2P gagal: ${error.message}`, true);
        }
        return;
    }

    const transfer = state.transfers.get(signal.transfer_id);
    if (!transfer) return;
    if (transfer.status !== 'accepted') return;

    const currentIsSender = String(transfer.sender_id) === String(state.user.id);
    const expectedPeer = currentIsSender ? String(transfer.receiver_id) : String(transfer.sender_id);
    if (!expectedPeer || from !== expectedPeer) return;

    try {
        if (signal.type === 'offer') {
            if (currentIsSender || from !== String(transfer.sender_id)) return;
            const peer = makePeer(transfer, false);
            await peer.pc.setRemoteDescription(signal.payload.description);
            await drainCandidates(transfer.id, peer);
            const answer = await peer.pc.createAnswer();
            await peer.pc.setLocalDescription(answer);
            await sendSignal(transfer, transfer.sender_id, 'answer', {
                description: peer.pc.localDescription,
            });
        } else if (signal.type === 'answer') {
            if (!currentIsSender || from !== String(transfer.receiver_id)) return;
            const peer = state.peers.get(transfer.id);
            if (!peer || peer.pc.remoteDescription) return;
            await peer.pc.setRemoteDescription(signal.payload.description);
            await drainCandidates(transfer.id, peer);
        } else if (signal.type === 'candidate') {
            const peer = state.peers.get(transfer.id);
            if (!peer || !peer.pc.remoteDescription) {
                const pending = state.pendingCandidates.get(transfer.id) ?? [];
                pending.push(signal.payload.candidate);
                state.pendingCandidates.set(transfer.id, pending);
            } else {
                await peer.pc.addIceCandidate(signal.payload.candidate);
            }
        }
    } catch (error) {
        await markTransferFailed(transfer.id, `Signaling WebRTC gagal: ${error.message}`);
    }
}

async function drainCandidates(transferId, peer) {
    const candidates = state.pendingCandidates.get(transferId) ?? [];
    state.pendingCandidates.delete(transferId);
    for (const candidate of candidates) {
        await peer.pc.addIceCandidate(candidate);
    }
}

function bindDataChannel(peer, channel) {
    peer.channel = channel;
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = 256 * 1024;
    channel.addEventListener('open', () => {
        if (peer.initiator) void sendFile(peer);
    });
    channel.addEventListener('message', (event) => void receiveFileData(peer, event.data));
    channel.addEventListener('error', () => {
        void markTransferFailed(peer.transfer.id, 'DataChannel mengalami error.');
    });
}

async function sendFile(peer) {
    const { file, transfer, channel } = peer;
    if (!file || !channel || channel.readyState !== 'open') return;

    try {
        channel.send(JSON.stringify({
            type: 'start',
            transferId: transfer.id,
            fileName: transfer.file_name,
            fileSize: transfer.file_size,
            mimeType: transfer.mime_type,
        }));

        let sent = 0;
        while (sent < file.size) {
            if (channel.readyState !== 'open' || peer.finished) {
                throw new Error('Koneksi transfer terputus.');
            }
            if (channel.bufferedAmount > 1024 * 1024) {
                await waitForBufferedAmount(channel);
            }
            const chunk = await file.slice(sent, sent + CHUNK_SIZE).arrayBuffer();
            channel.send(chunk);
            sent += chunk.byteLength;
            setTransferProgress(transfer.id, {
                direction: 'Mengirim',
                percent: Math.min(99, Math.floor((sent / file.size) * 100)),
            });
        }

        channel.send(JSON.stringify({ type: 'end', transferId: transfer.id }));
        peer.finished = true;
        setTransferProgress(transfer.id, { direction: 'Menunggu penerima', percent: 100 });
    } catch (error) {
        await markTransferFailed(transfer.id, error.message);
    }
}

function waitForBufferedAmount(channel) {
    if (channel.bufferedAmount <= channel.bufferedAmountLowThreshold) return Promise.resolve();

    return new Promise((resolve, reject) => {
        const cleanup = () => {
            channel.removeEventListener('bufferedamountlow', onLow);
            channel.removeEventListener('close', onClose);
        };
        const onLow = () => {
            cleanup();
            resolve();
        };
        const onClose = () => {
            cleanup();
            reject(new Error('Koneksi transfer terputus.'));
        };
        channel.addEventListener('bufferedamountlow', onLow, { once: true });
        channel.addEventListener('close', onClose, { once: true });
    });
}

async function receiveFileData(peer, data) {
    const transfer = peer.transfer;
    if (typeof data === 'string') {
        let frame;
        try {
            frame = JSON.parse(data);
        } catch {
            await markTransferFailed(transfer.id, 'Data transfer tidak valid.');
            return;
        }

        if (frame.transferId !== transfer.id) {
            await markTransferFailed(transfer.id, 'ID transfer tidak sesuai.');
            return;
        }

        if (frame.type === 'start') {
            if (
                peer.initiator
                || frame.fileSize !== transfer.file_size
                || frame.fileName !== transfer.file_name
            ) {
                await markTransferFailed(transfer.id, 'Metadata file tidak sesuai permintaan.');
                return;
            }
            peer.receivingStarted = true;
            setTransferProgress(transfer.id, { direction: 'Menerima', percent: 0 });
        } else if (frame.type === 'end') {
            if (!peer.receivingStarted || peer.receivedBytes !== transfer.file_size) {
                await markTransferFailed(transfer.id, 'Ukuran file hasil transfer tidak sesuai.');
                return;
            }
            peer.finished = true;
            await completeReceivedFile(peer);
        }
        return;
    }

    if (!(data instanceof ArrayBuffer) || !peer.receivingStarted || peer.initiator) {
        await markTransferFailed(transfer.id, 'Chunk file tidak diharapkan.');
        return;
    }

    if (data.byteLength > CHUNK_SIZE || peer.receivedBytes + data.byteLength > transfer.file_size) {
        await markTransferFailed(transfer.id, 'Ukuran chunk melewati batas.');
        return;
    }

    peer.chunks.push(data);
    peer.receivedBytes += data.byteLength;
    setTransferProgress(transfer.id, {
        direction: 'Menerima',
        percent: Math.min(99, Math.floor((peer.receivedBytes / transfer.file_size) * 100)),
    });
}

async function completeReceivedFile(peer) {
    const transfer = peer.transfer;
    const blob = new Blob(peer.chunks, { type: transfer.mime_type || 'application/octet-stream' });
    const safeName = transfer.file_name.replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '') || 'file';

    const isImage = isImageMimeType(transfer.mime_type, safeName);
    const isVideo = !isImage && isVideoMimeType(transfer.mime_type, safeName);
    if (isImage || isVideo) {
        const mediaUrl = URL.createObjectURL(blob);
        const message = {
            id: `${isVideo ? 'vid' : 'img'}-${transfer.id}`,
            user_id: transfer.sender_id,
            user_name: transfer.sender_name,
            body: `[${isVideo ? 'Video' : 'Foto'}] ${safeName}`,
            kind: isVideo ? 'video' : 'image',
            ...(isVideo
                ? { video: { name: safeName } }
                : { image: { name: safeName } }),
            created_at: new Date().toISOString(),
        };
        state.chatImageUrls.set(message.id, mediaUrl);
        addChatMessage(message);
        await updateTransfer(transfer.id, 'complete');
        state.transfers.delete(transfer.id);
        state.transferProgress.delete(transfer.id);
        renderTransfers();
        return;
    }

    const downloadUrl = URL.createObjectURL(blob);
    setTransferProgress(transfer.id, {
        direction: 'Selesai',
        percent: 100,
        downloadUrl,
        downloadName: safeName,
    });
    await updateTransfer(transfer.id, 'complete');
    showToast(`File ${safeName} selesai diterima.`);
}

async function markTransferFailed(transferId, message) {
    const transfer = state.transfers.get(transferId);
    if (!transfer || ['completed', 'failed', 'cancelled', 'declined'].includes(transfer.status)) return;
    state.transferProgress.set(transferId, { direction: 'Gagal', percent: 0 });
    renderTransfers();
    showToast(message, true);

    await updateTransfer(transferId, 'fail');
    closePeer(transferId);
}

function closePeer(transferId) {
    const peer = state.peers.get(transferId);
    if (!peer) return;
    peer.finished = true;
    try {
        peer.channel?.close();
        peer.pc.close();
    } finally {
        state.peers.delete(transferId);
        state.pendingCandidates.delete(transferId);
        state.files.delete(transferId);
    }
}

function inviteUrl() {
    if (!state.room) return null;
    const invite = new URL(window.location.href);
    invite.searchParams.set('room', state.room.id);
    if (state.room.proof) invite.searchParams.set('proof', state.room.proof);
    else invite.searchParams.delete('proof');
    invite.searchParams.set('room_name', state.room.name);
    return invite.toString();
}

function markTersalin(button) {
    if (!button) return;
    const original = button.textContent;
    button.textContent = 'Tersalin ✓';
    button.classList.add('is-copied');
    button.disabled = true;
    window.setTimeout(() => {
        button.textContent = original;
        button.classList.remove('is-copied');
        button.disabled = false;
    }, 2000);
}

async function copyInvite(button = null) {
    const invite = inviteUrl();
    if (!invite) return;
    try {
        await navigator.clipboard.writeText(invite);
        markTersalin(button);
        showToast('Tautan undangan disalin.');
    } catch {
        showToast(invite);
    }
}

async function showQrCode() {
    if (!state.room) return;
    const invite = inviteUrl();
    if (!invite) return;
    try {
        await QRCode.toCanvas(el('#qr-canvas'), invite, {
            width: 240,
            margin: 1,
            color: { dark: '#17233c', light: '#ffffff' },
        });
        el('#qr-room-code').textContent =
        `${state.room.name} · ${state.room.id}`;
        el('#qr-share').hidden = typeof navigator.share !== 'function';
        el('#qr-dialog').showModal();
    } catch (error) {
        showToast(`QR tidak dapat dibuat: ${error.message}`, true);
    }
}

function parseRoomInvitationQr(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || text.length > 4096) {
        throw new Error('Isi QR tidak valid.');
    }

    try {
        const url = new URL(text, window.location.href);
        const roomId = url.searchParams.get('room');
        if (roomId) {
            return {
                id: roomId,
                proof: url.searchParams.get('proof'),
                name: url.searchParams.get('room_name'),
            };
        }
    } catch {
        // Raw room codes are supported below.
    }

    const match = /^([A-Z0-9]{12})(?:\.([a-f0-9]{32}))?$/i.exec(text);
    if (!match) {
        throw new Error('QR ini bukan undangan room NonovShare.');
    }

    return {
        id: match[1],
        proof: match[2] ?? null,
        name: null,
    };
}

async function loadRoomQrDecoder() {
    if (roomQrDecoder) return;

    roomQrDecoderPromise ??= import('jsqr').then((module) => module.default);

    try {
        roomQrDecoder = await roomQrDecoderPromise;
    } catch (error) {
        roomQrDecoderPromise = null;
        throw error;
    }
}

async function joinRoomFromQr(value) {
    let invitation;

    try {
        invitation = parseRoomInvitationQr(value);
    } catch (error) {
        showToast(error.message, true);
        return false;
    }

    await joinRoomFromQrInvitation(invitation);
    return true;
}

async function joinRoomFromQrInvitation(invitation) {
    const roomCode = String(invitation.id ?? '').toUpperCase();
    el('#room-code').value = invitation.proof
        ? `${roomCode}.${invitation.proof}`
        : roomCode;
    stopRoomQrCamera();

    const dialog = el('#join-qr-dialog');
    if (dialog.open) dialog.close();

    await joinRoom(invitation);
}

async function openRoomQrScanner() {
    const dialog = el('#join-qr-dialog');
    el('#retry-room-qr-camera').hidden = true;
    el('#room-qr-status').textContent = 'Mengaktifkan kamera...';
    if (!dialog.open) dialog.showModal();
    await startRoomQrCamera();
}

async function startRoomQrCamera() {
    stopRoomQrCamera();
    const dialog = el('#join-qr-dialog');
    const video = el('#room-qr-video');
    const status = el('#room-qr-status');

    if (!window.isSecureContext) {
        status.textContent = 'Kamera hanya bisa dipakai melalui HTTPS atau localhost.';
        el('#retry-room-qr-camera').hidden = false;
        return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
        status.textContent = 'Browser ini tidak mendukung akses kamera. Buka melalui HTTPS atau localhost.';
        el('#retry-room-qr-camera').hidden = false;
        return;
    }

    try {
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: { facingMode: { ideal: 'environment' } },
            });
        } catch (error) {
            if (!['OverconstrainedError', 'NotFoundError'].includes(error?.name)) throw error;
            stream = await navigator.mediaDevices.getUserMedia({
                audio: false,
                video: true,
            });
        }

        if (!dialog.open) {
            stream.getTracks().forEach((track) => track.stop());
            return;
        }

        roomQrCameraStream = stream;
        video.srcObject = stream;
        await video.play();

        status.textContent = 'Kamera aktif, menyiapkan pemindai QR...';
        await loadRoomQrDecoder();
        if (!dialog.open || !roomQrCameraStream) return;

        roomQrLastScanAt = 0;
        status.textContent = 'Arahkan kamera ke QR undangan room.';
        roomQrAnimationFrame = window.requestAnimationFrame(scanRoomQrFrame);
    } catch (error) {
        stopRoomQrCamera();
        if (!dialog.open) return;
        status.textContent = error?.name === 'InsecureContextError'
            ? error.message
            : mediaErrorMessage(error, 'kamera');
        el('#retry-room-qr-camera').hidden = false;
    }
}

function scanRoomQrFrame() {
    if (!roomQrCameraStream) return;

    const now = Date.now();
    const video = el('#room-qr-video');
    if (
        now - roomQrLastScanAt >= 120
        && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
        && video.videoWidth > 0
    ) {
        roomQrLastScanAt = now;
        const scale = Math.min(1, 1200 / video.videoWidth);
        const width = Math.max(1, Math.round(video.videoWidth * scale));
        const height = Math.max(1, Math.round(video.videoHeight * scale));

        if (!roomQrCanvas) {
            roomQrCanvas = document.createElement('canvas');
            roomQrCanvasContext = roomQrCanvas.getContext('2d', {
                willReadFrequently: true,
            });
        }

        if (!roomQrCanvasContext) {
            el('#room-qr-status').textContent = 'Browser tidak dapat memproses video kamera.';
            stopRoomQrCamera();
            return;
        }

        roomQrCanvas.width = width;
        roomQrCanvas.height = height;
        roomQrCanvasContext.drawImage(video, 0, 0, width, height);

        const imageData = roomQrCanvasContext.getImageData(0, 0, width, height);
        const result = roomQrDecoder(imageData.data, width, height, {
            inversionAttempts: 'attemptBoth',
        });

        if (result?.data) {
            try {
                const invitation = parseRoomInvitationQr(result.data);
                void joinRoomFromQrInvitation(invitation);
                return;
            } catch (error) {
                el('#room-qr-status').textContent = error.message;
            }
        }
    }

    roomQrAnimationFrame = window.requestAnimationFrame(scanRoomQrFrame);
}

function stopRoomQrCamera() {
    if (roomQrAnimationFrame !== null) {
        window.cancelAnimationFrame(roomQrAnimationFrame);
        roomQrAnimationFrame = null;
    }

    roomQrCameraStream?.getTracks().forEach((track) => track.stop());
    roomQrCameraStream = null;
    const video = el('#room-qr-video');
    if (video) video.srcObject = null;
}

async function onRoomQrImageSelection(event) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    try {
        if (file.type && !file.type.startsWith('image/')) {
            throw new Error('Pilih file gambar yang berisi QR.');
        }
        if (file.size > 20 * 1024 * 1024) {
            throw new Error('Ukuran foto QR maksimal 20 MB.');
        }
        if (typeof createImageBitmap !== 'function') {
            throw new Error('Browser ini tidak mendukung pembacaan foto QR.');
        }

        await loadRoomQrDecoder();
        const bitmap = await createImageBitmap(file);
        let result;

        try {
            const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
            const width = Math.max(1, Math.round(bitmap.width * scale));
            const height = Math.max(1, Math.round(bitmap.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d', { willReadFrequently: true });

            if (!context) throw new Error('Foto QR tidak dapat diproses.');
            context.drawImage(bitmap, 0, 0, width, height);
            const imageData = context.getImageData(0, 0, width, height);
            result = roomQrDecoder(imageData.data, width, height, {
                inversionAttempts: 'attemptBoth',
            });
        } finally {
            bitmap.close();
        }

        if (!result?.data) {
            throw new Error('QR tidak ditemukan di foto. Coba foto yang lebih jelas.');
        }

        await joinRoomFromQr(result.data);
    } catch (error) {
        showToast(error.message, true);
    } finally {
        input.value = '';
    }
}

function qrFile() {
    return new Promise((resolve, reject) => {
        el('#qr-canvas').toBlob((blob) => {
            if (!blob) {
                reject(new Error('QR belum siap.'));
                return;
            }
            const name = `nonovshare-${state.room?.id ?? 'room'}.png`;
            resolve(new File([blob], name, { type: 'image/png' }));
        }, 'image/png');
    });
}

async function downloadQrCode() {
    try {
        const file = await qrFile();
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('QR diunduh.');
    } catch (error) {
        showToast(`QR gagal diunduh: ${error.message}`, true);
    }
}

async function shareQrCode() {
    const invite = inviteUrl();
    if (!invite) return;
    try {
        const file = await qrFile();
        if (navigator.canShare?.({ files: [file] })) {
            await navigator.share({ files: [file], title: state.room.name, text: invite });
        } else {
            await navigator.share({ title: state.room.name, text: invite });
        }
    } catch (error) {
        if (error.name !== 'AbortError') showToast(`Gagal membagikan: ${error.message}`, true);
    }
}


async function leaveRoom() {
    const room = state.room;
    if (!room) return;

    if (state.voiceRecorder?.context === 'room') {
        await finishVoiceRecording(false);
    }

    for (const transferId of [...state.peers.keys()]) closePeer(transferId);
    for (const userId of [...state.chatPeers.keys()]) closeChatPeer(userId);
    const channel = state.channel;
    const wasPresenceEntered = state.presenceEntered;
    try {
        await channel?.presence.leave({
            name: state.user.name,
            session: PRIVATE_SESSION_ID,
            explicitLeave: true,
        });
    } catch {
        // The connection may already be closed; Ably removes the presence member after disconnect.
    }
    if (wasPresenceEntered) moveRoomToHistory(room.id);
    state.ably?.close();
    state.channel = null;
    state.ably = null;

    for (const progress of state.transferProgress.values()) {
        if (progress.downloadUrl) URL.revokeObjectURL(progress.downloadUrl);
    }
    state.room = null;
    state.onlineUsers.clear();
    state.blockedNetworkPeers.clear();
    state.networkFingerprint = null;
    state.presenceEntered = false;
    clearRoomConnectionHistoryState();
    state.pendingChatMessage = null;
    state.chatMessageSending = false;
    state.transfers.clear();
    state.transferProgress.clear();
    state.files.clear();
    state.pendingCandidates.clear();
    state.chatCandidates.clear();
    state.pendingTransferRequest = null;
    el('#active-room').hidden = true;
    el('#copy-invite').disabled = true;
    el('#show-qr').disabled = true;
    el('#room-empty').hidden = false;
    el('#online-members').replaceChildren();
    el('#chat-messages').replaceChildren();
    el('#transfers-list').replaceChildren();
    const url = new URL(window.location.href);
    url.searchParams.delete('room');
    url.searchParams.delete('proof');
    window.history.replaceState({}, '', url);
    renderNavigationSelection();
}

async function handleUsernameSubmit(event) {
    event.preventDefault();

    const errorElement = el('#username-error');
    errorElement.textContent = '';

    const previousName = state.user.name;
    let name;

    try {
        name = saveUsername(el('#username-input').value);
    } catch (error) {
        errorElement.textContent = error.message;
        return;
    }

    const currentUser = state.onlineUsers.get(String(state.user.id));

    if (currentUser) {
        currentUser.name = name;
        state.onlineUsers.set(String(state.user.id), currentUser);
        renderOnlineUsers();
    }

    el('#username-dialog').close();

    let roomUpdateFailed = false;
    let privateUpdateFailed = false;

    if (state.channel && state.presenceEntered) {
        try {
            await state.channel.presence.update({
                name,
                session: PRIVATE_SESSION_ID,
            });
        } catch {
            roomUpdateFailed = true;
        }
    }

    if (state.privateChannel) {
        try {
            await state.privateChannel.presence.update({
                name,
                session: PRIVATE_SESSION_ID,
            });
        } catch {
            privateUpdateFailed = true;
        }
    }

    if (roomUpdateFailed || privateUpdateFailed) {
        showToast(
            'Username tersimpan, tetapi pembaruan nama pada sebagian koneksi gagal.',
            true,
        );
    } else {
        showToast('Username berhasil diperbarui.');
    }

    if (previousName !== name) updateOwnMessageAuthors(name);
}


function preferredTheme() {
    try {
        const saved = window.localStorage.getItem(THEME_KEY);
        if (saved === 'dark' || saved === 'light') return saved;
    } catch {
        // localStorage tidak tersedia; gunakan tema default.
    }
    return 'light';
}

function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    const icon = el('#theme-icon');
    const toggle = el('#theme-toggle');
    if (icon) icon.textContent = isDark ? '☀' : '☾';
    if (toggle) {
        toggle.setAttribute('aria-pressed', String(isDark));
        toggle.setAttribute('aria-label', isDark ? 'Aktifkan tema terang' : 'Aktifkan tema gelap');
        toggle.title = isDark ? 'Aktifkan tema terang' : 'Aktifkan tema gelap';
    }
    el('meta[name="theme-color"]')?.setAttribute('content', isDark ? '#1e1f22' : '#ffffff');
}

function refreshPresenceOnResume() {
    if (document.visibilityState !== 'visible') return;

    expireOverdueRoomConnectionHistory();
    refreshPrivateConnectionHeartbeat();

    if (state.channel && state.presenceEntered) {
        void state.channel.presence.enter({
            name: state.user.name,
            session: PRIVATE_SESSION_ID,
        }).catch((error) => {
            console.error('Presence room gagal dipulihkan:', error);
        });
    }

    if (state.privateChannel) {
        void state.privateChannel.presence.enter({
            name: state.user.name,
            session: PRIVATE_SESSION_ID,
        }).catch((error) => {
            console.error('Presence chat pribadi gagal dipulihkan:', error);
        });
    }
}

function toggleTheme() {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try {
        window.localStorage.setItem(THEME_KEY, next);
    } catch {
        // Tidak bisa menyimpan pilihan; tema tetap berlaku untuk sesi ini.
    }
}

function bindEvents() {
    const roomNameInput = el('#room-name');
    if (roomNameInput) {
        roomNameInput.value = suggestedRoomName();
    }
    bindChatInputBehaviors();
    el('#create-room-form').addEventListener('submit', (event) => void createRoom(event));
    el('#join-room-form').addEventListener('submit', (event) => {
        event.preventDefault();
        void joinRoom(el('#room-code').value);
    });
    el('#chat-form').addEventListener('submit', (event) => void sendChat(event));
    el('#private-chat-form').addEventListener(
    'submit',
    (event) => void sendPrivateChat(event)
    );
    el('#private-file-input').addEventListener(
    'change',
    onPrivateFileSelection,
    );

    el('#private-send-file')?.addEventListener(
        'click',
        sendPrivateFileRequest,
    );

    el('#close-send-file')?.addEventListener('click', () => {
        el('#send-file-dialog')?.close();
    });
    el('#cancel-send-file')?.addEventListener('click', () => {
        el('#send-file-dialog')?.close();
    });
    el('#send-file-dialog')?.addEventListener('close', () => {
        if (!state.transferSubmitting) {
            state.selectedFile = null;
            state.pendingTransferRequest = null;
            if (el('#file-input')) el('#file-input').value = '';
        }
    });

    bindAttachMenus();
    bindCameraDialog();
    bindStickerSystem();

    el('#end-private-chat').addEventListener('click', () => {
        void endPrivateChat();
    });

    el('#close-private-chat').addEventListener('click', () => {
    state.selectedPrivateUser = null;
    forgetLastPrivateUser();

    restorePreviousChatView();
    renderPrivateOnlineUsers();
    });
        el('#file-input').addEventListener('change', onFileSelection);
    el('#send-file-form').addEventListener('submit', (event) => void requestFileTransfer(event));
    el('#recipient-select').addEventListener('change', () => {
    state.pendingTransferRequest = null;
    updateRecipientSelectionControls();
    updateFileButton();
    });

    el('#select-all-recipients').addEventListener('click', () => {
    const select = el('#recipient-select');

    const shouldSelectAll = [...select.options].some(
        option => !option.selected
    );

    for (const option of select.options) {
        option.selected = shouldSelectAll;
    }

    state.pendingTransferRequest = null;
    updateRecipientSelectionControls();
    updateFileButton();
    });

    el('#copy-invite').addEventListener('click', () => void copyInvite());
    el('#show-qr').addEventListener('click', () => void showQrCode());
    el('#top-user').addEventListener('click', () => {
    el('#username-input').value = state.user.name;
    el('#username-error').textContent = '';
    el('#username-dialog').showModal();
    el('#username-input').focus();
    });

    el('#close-username').addEventListener('click', () => {
        el('#username-dialog').close();
    });

    el('#cancel-username').addEventListener('click', () => {
        el('#username-dialog').close();
    });

    el('#username-form').addEventListener('submit', (event) => {
        void handleUsernameSubmit(event);
    });

    el('#username-dialog').addEventListener('click', (event) => {
        if (event.target === el('#username-dialog')) {
            el('#username-dialog').close();
        }
    });
    for (const context of ['room', 'private']) {
        el(`#${context}-voice-button`).addEventListener('click', () => void startVoiceRecording(context));
        el(`#${context}-voice-cancel`).addEventListener('click', () => void finishVoiceRecording(false));
        el(`#${context}-voice-send`).addEventListener('click', () => void finishVoiceRecording(true));
    }

    el('#private-voice-call').addEventListener('click', () => void startCall('audio'));
    el('#private-video-call').addEventListener('click', () => void startCall('video'));
    el('#call-accept').addEventListener('click', () => void acceptIncomingCall());
    el('#call-decline').addEventListener('click', declineIncomingCall);
    el('#call-hangup').addEventListener('click', hangUpCall);
    el('#call-toggle-mic').addEventListener('click', toggleCallMicrophone);
    el('#call-toggle-camera').addEventListener('click', toggleCallCamera);
    el('#call-dialog').addEventListener('cancel', (event) => event.preventDefault());
    window.addEventListener('pagehide', () => {
        if (state.room && state.presenceEntered) moveRoomToHistory(state.room.id);
        markPrivateConnectionsOffline();
        if (state.call) void sendCallSignal(state.call, 'call-end').catch(() => {});
    });
    document.addEventListener('visibilitychange', () => {
        clearVisibleConversationUnread();
        refreshPresenceOnResume();
    });
    window.addEventListener('online', refreshPresenceOnResume);

    el('#theme-toggle').addEventListener('click', toggleTheme);
    el('#close-qr').addEventListener('click', () => el('#qr-dialog').close());
    el('#qr-download').addEventListener('click', () => void downloadQrCode());
    el('#qr-copy').addEventListener('click', (event) => void copyInvite(event.currentTarget));
    el('#qr-share').addEventListener('click', () => void shareQrCode());
    el('#scan-room-qr').addEventListener('click', () => void openRoomQrScanner());
    el('#upload-room-qr').addEventListener('click', () => el('#room-qr-file').click());
    el('#room-qr-file').addEventListener('change', onRoomQrImageSelection);
    el('#close-room-qr-scanner').addEventListener('click', () => {
        el('#join-qr-dialog').close();
    });
    el('#retry-room-qr-camera').addEventListener('click', () => {
        el('#retry-room-qr-camera').hidden = true;
        el('#room-qr-status').textContent = 'Mengaktifkan kamera...';
        void startRoomQrCamera();
    });
    el('#join-qr-dialog').addEventListener('close', stopRoomQrCamera);
    el('#join-qr-dialog').addEventListener('click', (event) => {
        if (event.target === el('#join-qr-dialog')) {
            el('#join-qr-dialog').close();
        }
    });
    el('#leave-room').addEventListener('click', () => void leaveRoom());
    el('#qr-dialog').addEventListener('click', (event) => {
        if (event.target === el('#qr-dialog')) el('#qr-dialog').close();
    });
    window.addEventListener('storage', (event) => {
        if (event.key === LOCAL_ROOMS_KEY) loadRecentRooms();
    });
}

const cameraState = {
    stream: null,
    facingMode: 'environment',
    target: 'room',
    mode: 'photo',
    mirrored: true,
    capturedFile: null,
    mediaRecorder: null,
    recordedChunks: [],
    recTimer: null,
    recStartedAt: 0,
};

function closeAllAttachMenus() {
    for (const target of ['room', 'private']) {
        const button = el(`#${target}-attach-button`);
        const menu = el(`#${target}-attach-menu`);
        if (menu) menu.hidden = true;
        if (button) button.setAttribute('aria-expanded', 'false');
    }
    closeAllStickerPickers?.();
}

function bindAttachMenus() {
    for (const target of ['room', 'private']) {
        const button = el(`#${target}-attach-button`);
        const menu = el(`#${target}-attach-menu`);
        if (!button || !menu) continue;

        button.addEventListener('click', (event) => {
            event.stopPropagation();
            const isOpen = !menu.hidden;
            closeAllAttachMenus();
            if (!isOpen) {
                menu.hidden = false;
                button.setAttribute('aria-expanded', 'true');
            }
        });
    }

    document.querySelectorAll('.attach-option').forEach((option) => {
        option.addEventListener('click', () => {
            const action = option.dataset.attachAction;
            const target = option.dataset.attachTarget || 'room';
            closeAllAttachMenus();

            if (action === 'file') {
                if (target === 'private') {
                    if (!state.selectedPrivateUser) {
                        showToast('Pilih pengguna terlebih dahulu.', true);
                        return;
                    }
                    el('#private-file-input')?.click();
                } else {
                    if (!state.room) {
                        showToast('Masuk atau buat room terlebih dahulu.', true);
                        return;
                    }
                    el('#file-input')?.click();
                }
            } else if (action === 'camera') {
                void openCameraDialog(target);
            }
        });
    });

    document.addEventListener('click', (event) => {
        if (!event.target.closest('.attach-wrapper')) {
            closeAllAttachMenus();
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            closeAllAttachMenus();
        }
    });
}

function stopCameraStream() {
    if (cameraState.mediaRecorder && cameraState.mediaRecorder.state !== 'inactive') {
        try {
            cameraState.mediaRecorder.stop();
        } catch {
            // Abaikan jika sudah berhenti.
        }
    }
    cameraState.mediaRecorder = null;
    if (cameraState.recTimer) {
        clearInterval(cameraState.recTimer);
        cameraState.recTimer = null;
    }
    if (cameraState.stream) {
        for (const track of cameraState.stream.getTracks()) {
            track.stop();
        }
        cameraState.stream = null;
    }
    const preview = el('#camera-preview');
    if (preview) preview.srcObject = null;
}

function resetCameraPreviewUi() {
    cameraState.capturedFile = null;
    cameraState.recordedChunks = [];
    if (cameraState.recTimer) {
        clearInterval(cameraState.recTimer);
        cameraState.recTimer = null;
    }

    const preview = el('#camera-preview');
    const snapshot = el('#camera-snapshot');
    const playback = el('#camera-video-playback');

    if (snapshot?.src?.startsWith('blob:')) URL.revokeObjectURL(snapshot.src);
    if (playback?.src?.startsWith('blob:')) URL.revokeObjectURL(playback.src);

    if (preview) preview.hidden = false;
    if (snapshot) {
        snapshot.hidden = true;
        snapshot.removeAttribute('src');
    }
    if (playback) {
        playback.pause();
        playback.hidden = true;
        playback.removeAttribute('src');
    }

    if (el('#camera-rec-badge')) el('#camera-rec-badge').hidden = true;
    if (el('#camera-rec-timer')) el('#camera-rec-timer').textContent = '0:00';
    if (el('#camera-error')) {
        el('#camera-error').hidden = true;
        el('#camera-error').textContent = '';
    }

    const actionBtn = el('#camera-action-button');
    if (actionBtn) {
        actionBtn.hidden = false;
        actionBtn.classList.remove('is-recording');
        actionBtn.classList.toggle('is-video', cameraState.mode === 'video');
        actionBtn.setAttribute('aria-label', cameraState.mode === 'video' ? 'Rekam video' : 'Ambil foto');
        actionBtn.title = cameraState.mode === 'video' ? 'Rekam video' : 'Ambil foto';
    }
    if (el('#camera-switch')) el('#camera-switch').hidden = false;
    if (el('#camera-mirror')) el('#camera-mirror').hidden = false;
    if (el('#camera-review-controls')) el('#camera-review-controls').hidden = true;
    const modeSwitch = el('.camera-mode-switch');
    if (modeSwitch) modeSwitch.hidden = false;
}

function setCameraMode(mode) {
    if (cameraState.mediaRecorder?.state === 'recording') return;
    const changed = cameraState.mode !== mode;
    cameraState.mode = mode;

    const photoBtn = el('#camera-mode-photo');
    const videoBtn = el('#camera-mode-video');
    const isVideo = mode === 'video';

    photoBtn?.classList.toggle('is-active', !isVideo);
    videoBtn?.classList.toggle('is-active', isVideo);
    photoBtn?.setAttribute('aria-selected', String(!isVideo));
    videoBtn?.setAttribute('aria-selected', String(isVideo));

    const actionBtn = el('#camera-action-button');
    if (actionBtn) {
        actionBtn.classList.toggle('is-video', isVideo);
        actionBtn.setAttribute('aria-label', isVideo ? 'Rekam video' : 'Ambil foto');
        actionBtn.title = isVideo ? 'Rekam video' : 'Ambil foto';
    }

    const panel = el('#camera-panel');
    if (changed && panel && !panel.hidden && !cameraState.capturedFile) {
        void startCameraStream();
    }
}

async function startCameraStream() {
    stopCameraStream();
    const errorEl = el('#camera-error');
    if (errorEl) {
        errorEl.hidden = true;
        errorEl.textContent = '';
    }

    if (!navigator.mediaDevices?.getUserMedia) {
        if (errorEl) {
            errorEl.textContent = 'Browser tidak mendukung akses kamera langsung.';
            errorEl.hidden = false;
        }
        return false;
    }

    const wantAudio = cameraState.mode === 'video';
    try {
        cameraState.stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: cameraState.facingMode } },
            audio: wantAudio,
        });
    } catch {
        try {
            cameraState.stream = await navigator.mediaDevices.getUserMedia({
                video: true,
                audio: false,
            });
        } catch (err) {
            if (errorEl) {
                errorEl.textContent = `Tidak dapat membuka kamera: ${err?.message || 'izin ditolak'}.`;
                errorEl.hidden = false;
            }
            return false;
        }
    }

    const preview = el('#camera-preview');
    if (preview) {
        preview.srcObject = cameraState.stream;
        await preview.play().catch(() => {});
    }
    return true;
}

function closeCameraPanel() {
    const panel = el('#camera-panel');
    if (panel) panel.hidden = true;
    stopCameraStream();
    resetCameraPreviewUi();
}

async function openCameraDialog(target) {
    if (target === 'room' && !state.room) {
        showToast('Masuk atau buat room terlebih dahulu.', true);
        return;
    }
    if (target === 'private' && !state.selectedPrivateUser) {
        showToast('Pilih pengguna terlebih dahulu.', true);
        return;
    }

    cameraState.target = target;
    cameraState.mode = 'photo';
    setCameraMode('photo');
    resetCameraPreviewUi();
    el('#camera-preview')?.classList.toggle('is-mirrored', cameraState.mirrored);
    const mirrorBtn = el('#camera-mirror');
    if (mirrorBtn) {
        mirrorBtn.classList.toggle('is-active', cameraState.mirrored);
        mirrorBtn.setAttribute('aria-pressed', String(cameraState.mirrored));
    }
    const panel = el('#camera-panel');
    if (!panel) return;
    panel.hidden = false;
    await startCameraStream();
}

function showCameraReviewState() {
    if (el('#camera-action-button')) el('#camera-action-button').hidden = true;
    if (el('#camera-switch')) el('#camera-switch').hidden = true;
    if (el('#camera-mirror')) el('#camera-mirror').hidden = true;
    if (el('#camera-mirror')) el('#camera-mirror').hidden = true;
    if (el('#camera-review-controls')) el('#camera-review-controls').hidden = false;
    const modeSwitch = el('.camera-mode-switch');
    if (modeSwitch) modeSwitch.hidden = true;
}

function captureCameraPhoto() {
    const preview = el('#camera-preview');
    const snapshot = el('#camera-snapshot');
    if (!preview || !preview.videoWidth || !preview.videoHeight) {
        showToast('Kamera belum siap.', true);
        return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = preview.videoWidth;
    canvas.height = preview.videoHeight;
    const ctx = canvas.getContext('2d');
    if (cameraState.mirrored) {
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
    }
    ctx.drawImage(preview, 0, 0, canvas.width, canvas.height);

    canvas.toBlob((blob) => {
        if (!blob) {
            showToast('Gagal mengambil foto.', true);
            return;
        }
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        cameraState.capturedFile = new File([blob], `foto-${stamp}.jpg`, { type: 'image/jpeg' });

        if (snapshot) {
            snapshot.src = URL.createObjectURL(blob);
            snapshot.hidden = false;
        }
        preview.hidden = true;
        showCameraReviewState();
    }, 'image/jpeg', 0.92);
}

function startCameraVideoRecording() {
    if (!cameraState.stream) {
        showToast('Kamera belum siap.', true);
        return;
    }
    if (typeof MediaRecorder === 'undefined') {
        showToast('Browser tidak mendukung perekaman video.', true);
        return;
    }

    const mimeCandidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        'video/mp4',
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';

    let recordStream = cameraState.stream;
    let mirrorRafId = null;
    let mirrorCanvasStream = null;
    let isRecordingActive = true;
    const preview = el('#camera-preview');

    if (cameraState.mirrored && preview && preview.videoWidth && preview.videoHeight && typeof HTMLCanvasElement.prototype.captureStream === 'function') {
        const canvas = document.createElement('canvas');
        canvas.width = preview.videoWidth;
        canvas.height = preview.videoHeight;
        const ctx = canvas.getContext('2d');

        const drawFrame = () => {
            if (!isRecordingActive) return;
            ctx.save();
            ctx.translate(canvas.width, 0);
            ctx.scale(-1, 1);
            ctx.drawImage(preview, 0, 0, canvas.width, canvas.height);
            ctx.restore();
            mirrorRafId = requestAnimationFrame(drawFrame);
        };

        drawFrame();
        mirrorCanvasStream = canvas.captureStream(30);
        for (const audioTrack of cameraState.stream.getAudioTracks()) {
            mirrorCanvasStream.addTrack(audioTrack);
        }
        recordStream = mirrorCanvasStream;
    }

    cameraState.recordedChunks = [];
    try {
        cameraState.mediaRecorder = new MediaRecorder(
            recordStream,
            mimeType ? { mimeType } : undefined,
        );
    } catch (err) {
        isRecordingActive = false;
        if (mirrorRafId) cancelAnimationFrame(mirrorRafId);
        if (mirrorCanvasStream) {
            for (const track of mirrorCanvasStream.getVideoTracks()) {
                track.stop();
            }
        }
        showToast(`Gagal memulai rekaman video: ${err?.message || 'tidak didukung'}`, true);
        return;
    }

    cameraState.mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
            cameraState.recordedChunks.push(event.data);
        }
    };

    cameraState.mediaRecorder.onstop = () => {
        isRecordingActive = false;
        if (mirrorRafId) {
            cancelAnimationFrame(mirrorRafId);
            mirrorRafId = null;
        }
        if (mirrorCanvasStream) {
            for (const track of mirrorCanvasStream.getVideoTracks()) {
                track.stop();
            }
            mirrorCanvasStream = null;
        }
        if (cameraState.recTimer) {
            clearInterval(cameraState.recTimer);
            cameraState.recTimer = null;
        }
        if (el('#camera-rec-badge')) el('#camera-rec-badge').hidden = true;

        const panel = el('#camera-panel');
        if (!panel || panel.hidden || !cameraState.recordedChunks.length) return;

        const outType = cameraState.mediaRecorder?.mimeType || 'video/webm';
        const ext = outType.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(cameraState.recordedChunks, { type: outType });
        if (blob.size > MAX_FILE_SIZE) {
            showToast('Ukuran video melebihi batas 100 MB.', true);
            resetCameraPreviewUi();
            return;
        }

        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        cameraState.capturedFile = new File([blob], `video-${stamp}.${ext}`, { type: outType });

        const preview = el('#camera-preview');
        const playback = el('#camera-video-playback');
        if (preview) preview.hidden = true;
        if (playback) {
            playback.src = URL.createObjectURL(blob);
            playback.hidden = false;
        }
        showCameraReviewState();
    };

    cameraState.recStartedAt = Date.now();
    if (el('#camera-rec-timer')) el('#camera-rec-timer').textContent = '0:00';
    if (el('#camera-rec-badge')) el('#camera-rec-badge').hidden = false;
    if (el('#camera-switch')) el('#camera-switch').hidden = true;
    if (el('#camera-mirror')) el('#camera-mirror').hidden = true;
    const modeSwitch = el('.camera-mode-switch');
    if (modeSwitch) modeSwitch.hidden = true;

    const actionBtn = el('#camera-action-button');
    if (actionBtn) {
        actionBtn.classList.add('is-recording');
        actionBtn.setAttribute('aria-label', 'Hentikan rekaman video');
        actionBtn.title = 'Hentikan rekaman';
    }

    cameraState.recTimer = setInterval(() => {
        const secs = Math.floor((Date.now() - cameraState.recStartedAt) / 1000);
        if (el('#camera-rec-timer')) el('#camera-rec-timer').textContent = formatDuration(secs);
    }, 500);

    cameraState.mediaRecorder.start(250);
}

function stopCameraVideoRecording() {
    if (cameraState.mediaRecorder && cameraState.mediaRecorder.state === 'recording') {
        cameraState.mediaRecorder.stop();
    }
}

function bindCameraDialog() {
    const panel = el('#camera-panel');
    if (!panel) return;

    el('#close-camera')?.addEventListener('click', closeCameraPanel);

    el('#camera-mode-photo')?.addEventListener('click', () => setCameraMode('photo'));
    el('#camera-mode-video')?.addEventListener('click', () => setCameraMode('video'));

    el('#camera-switch')?.addEventListener('click', () => {
        cameraState.facingMode = cameraState.facingMode === 'environment' ? 'user' : 'environment';
        void startCameraStream();
    });

    el('#camera-mirror')?.addEventListener('click', () => {
        cameraState.mirrored = !cameraState.mirrored;
        el('#camera-preview')?.classList.toggle('is-mirrored', cameraState.mirrored);
        const mirrorBtn = el('#camera-mirror');
        if (mirrorBtn) {
            mirrorBtn.classList.toggle('is-active', cameraState.mirrored);
            mirrorBtn.setAttribute('aria-pressed', String(cameraState.mirrored));
        }
    });

    el('#camera-action-button')?.addEventListener('click', () => {
        if (cameraState.mode === 'photo') {
            captureCameraPhoto();
        } else if (cameraState.mediaRecorder?.state === 'recording') {
            stopCameraVideoRecording();
        } else {
            startCameraVideoRecording();
        }
    });

    el('#camera-retake')?.addEventListener('click', () => {
        resetCameraPreviewUi();
    });

    el('#camera-send')?.addEventListener('click', () => {
        const file = cameraState.capturedFile;
        const target = cameraState.target;
        if (!file) return;
        closeCameraPanel();

        if (target === 'private') {
            state.privateSelectedFile = file;
            sendPrivateFileRequest();
        } else {
            handleRoomFilePicked(file);
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !panel.hidden) {
            closeCameraPanel();
        }
    });
}

const typingState = {
    roomLocalTimer: null,
    roomLastSent: 0,
    privateLocalTimer: null,
    privateLastSent: 0,
    roomTypers: new Map(),
    privateTypers: new Map(),
};

function syncChatActionButton(context) {
    const isPrivate = context === 'private';
    const input = el(isPrivate ? '#private-chat-input' : '#chat-input');
    const voiceBtn = el(isPrivate ? '#private-voice-button' : '#room-voice-button');
    const sendBtn = el(isPrivate ? '#private-send-button' : '#room-send-button');
    if (!input || !voiceBtn || !sendBtn) return;

    const hasText = input.value.trim().length > 0;
    voiceBtn.hidden = hasText;
    sendBtn.hidden = !hasText;
}

function sendRoomTypingSignal(isTyping) {
    if (!state.room) return;
    const payload = JSON.stringify({ type: 'chat.typing', isTyping });
    for (const [userId, peer] of state.chatPeers.entries()) {
        if (userId !== String(state.user.id) && peer?.channel?.readyState === 'open') {
            try {
                peer.channel.send(payload);
            } catch {
                // Abaikan jika channel sedang tutup.
            }
        }
    }
}

function notifyRoomTyping(isTyping) {
    clearTimeout(typingState.roomLocalTimer);
    if (!isTyping) {
        typingState.roomLastSent = 0;
        sendRoomTypingSignal(false);
        return;
    }

    const now = Date.now();
    if (now - typingState.roomLastSent > 1400) {
        typingState.roomLastSent = now;
        sendRoomTypingSignal(true);
    }

    typingState.roomLocalTimer = setTimeout(() => {
        typingState.roomLastSent = 0;
        sendRoomTypingSignal(false);
    }, 2500);
}

function sendPrivateTypingSignal(isTyping) {
    const user = state.selectedPrivateUser;
    if (!user) return;
    const peer = state.privateChatPeers.get(String(user.id));
    if (peer?.channel?.readyState !== 'open') return;
    try {
        peer.channel.send(JSON.stringify({ type: 'private.chat.typing', isTyping }));
    } catch {
        // Abaikan jika channel sedang tutup.
    }
}

function notifyPrivateTyping(isTyping) {
    clearTimeout(typingState.privateLocalTimer);
    if (!isTyping) {
        typingState.privateLastSent = 0;
        sendPrivateTypingSignal(false);
        return;
    }

    const now = Date.now();
    if (now - typingState.privateLastSent > 1400) {
        typingState.privateLastSent = now;
        sendPrivateTypingSignal(true);
    }

    typingState.privateLocalTimer = setTimeout(() => {
        typingState.privateLastSent = 0;
        sendPrivateTypingSignal(false);
    }, 2500);
}

function setRoomPeerTyping(userId, isTyping) {
    const id = String(userId);
    const existing = typingState.roomTypers.get(id);
    if (existing?.timer) clearTimeout(existing.timer);

    if (!isTyping) {
        typingState.roomTypers.delete(id);
        renderRoomTypingIndicator();
        return;
    }

    const user = state.onlineUsers.get(id);
    const name = user?.name || 'Seseorang';
    const timer = setTimeout(() => {
        typingState.roomTypers.delete(id);
        renderRoomTypingIndicator();
    }, 4000);

    typingState.roomTypers.set(id, { name, timer });
    renderRoomTypingIndicator();
}

function renderRoomTypingIndicator() {
    const box = el('#room-typing-indicator');
    if (!box) return;
    const names = [...typingState.roomTypers.values()].map((entry) => entry.name);
    if (!names.length) {
        box.hidden = true;
        return;
    }

    const label = box.querySelector('.typing-label');
    if (label) {
        label.textContent = names.length === 1
            ? `${names[0]} sedang mengetik...`
            : `${names.length} orang sedang mengetik...`;
    }
    box.hidden = false;
}

function setPrivatePeerTyping(userId, isTyping) {
    const id = String(userId);
    const existing = typingState.privateTypers.get(id);
    if (existing?.timer) clearTimeout(existing.timer);

    if (!isTyping) {
        typingState.privateTypers.delete(id);
        renderPrivateTypingIndicator();
        return;
    }

    const user = state.privateOnlineUsers.get(id);
    const name = user?.name || state.selectedPrivateUser?.name || 'Pengguna';
    const timer = setTimeout(() => {
        typingState.privateTypers.delete(id);
        renderPrivateTypingIndicator();
    }, 4000);

    typingState.privateTypers.set(id, { name, timer });
    renderPrivateTypingIndicator();
}

function renderPrivateTypingIndicator() {
    const box = el('#private-typing-indicator');
    if (!box) return;
    const selectedId = state.selectedPrivateUser ? String(state.selectedPrivateUser.id) : null;
    const entry = selectedId ? typingState.privateTypers.get(selectedId) : null;

    if (!entry) {
        box.hidden = true;
        return;
    }

    const label = box.querySelector('.typing-label');
    if (label) {
        label.textContent = `${entry.name} sedang mengetik...`;
    }
    box.hidden = false;
}

function bindChatInputBehaviors() {
    const roomInput = el('#chat-input');
    if (roomInput) {
        roomInput.addEventListener('input', () => {
            syncChatActionButton('room');
            notifyRoomTyping(roomInput.value.trim().length > 0);
        });
        syncChatActionButton('room');
    }

    const privateInput = el('#private-chat-input');
    if (privateInput) {
        privateInput.addEventListener('input', () => {
            syncChatActionButton('private');
            notifyPrivateTyping(privateInput.value.trim().length > 0);
        });
        syncChatActionButton('private');
    }
}

let activeConfirmResolver = null;

function showAppConfirm({ title = 'Konfirmasi', message = '' }) {
    const dialog = el('#app-confirm-dialog');
    if (!dialog) {
        return Promise.resolve(false);
    }

    if (activeConfirmResolver) {
        activeConfirmResolver(false);
        activeConfirmResolver = null;
    }

    const titleEl = el('#app-confirm-title');
    const messageEl = el('#app-confirm-message');
    const acceptBtn = el('#app-confirm-accept');
    const rejectBtn = el('#app-confirm-reject');

    if (titleEl) titleEl.textContent = title;
    if (messageEl) messageEl.textContent = message;

    return new Promise((resolve) => {
        activeConfirmResolver = resolve;

        const finish = (result) => {
            if (activeConfirmResolver !== resolve) return;
            activeConfirmResolver = null;
            acceptBtn?.removeEventListener('click', onAccept);
            rejectBtn?.removeEventListener('click', onReject);
            dialog.removeEventListener('cancel', onCancel);
            dialog.removeEventListener('click', onBackdrop);
            if (dialog.open) dialog.close();
            resolve(result);
        };

        const onAccept = () => finish(true);
        const onReject = () => finish(false);
        const onCancel = (event) => {
            event.preventDefault();
            finish(false);
        };
        const onBackdrop = (event) => {
            if (event.target === dialog) finish(false);
        };

        acceptBtn?.addEventListener('click', onAccept);
        rejectBtn?.addEventListener('click', onReject);
        dialog.addEventListener('cancel', onCancel);
        dialog.addEventListener('click', onBackdrop);

        if (!dialog.open) dialog.showModal();
        acceptBtn?.focus();
    });
}

const STICKERS_KEY = 'sharing-stickers-v1';
const STICKER_COLORS = ['#ffffff', '#1b2d3e', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#ec4899'];

const stickerState = {
    list: loadStickers(),
    activeTarget: 'room',
    contextStickerId: null,
    previewSticker: null,
    editor: {
        editingId: null,
        baseDataUrl: '',
        baseImage: null,
        tool: 'draw',
        drawColor: '#ffffff',
        drawSize: 10,
        strokes: [],
        currentStroke: null,
        text: {
            value: '',
            color: '#ffffff',
            size: 46,
            x: 256,
            y: 420,
        },
        draggingText: false,
        dragOffsetX: 0,
        dragOffsetY: 0,
    },
};

function loadStickers() {
    try {
        const parsed = JSON.parse(window.localStorage.getItem(STICKERS_KEY) ?? '[]');
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((item) => item?.id && typeof item.dataUrl === 'string' && item.dataUrl.startsWith('data:image/'));
    } catch {
        return [];
    }
}

function saveStickers() {
    try {
        window.localStorage.setItem(STICKERS_KEY, JSON.stringify(stickerState.list.slice(0, 40)));
    } catch {
        showToast('Penyimpanan stiker penuh di browser.', true);
    }
}

function closeAllStickerPickers() {
    for (const target of ['room', 'private']) {
        const btn = el(`#${target}-sticker-button`);
        const picker = el(`#${target}-sticker-picker`);
        if (picker) picker.hidden = true;
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }
    hideStickerContextMenu();
}

function hideStickerContextMenu() {
    const menu = el('#sticker-context-menu');
    if (menu) menu.hidden = true;
    stickerState.contextStickerId = null;
}

function showStickerContextMenu(stickerId, clientX, clientY) {
    const menu = el('#sticker-context-menu');
    if (!menu) return;
    stickerState.contextStickerId = stickerId;
    menu.hidden = false;
    const rect = menu.getBoundingClientRect();
    const left = Math.min(clientX, window.innerWidth - rect.width - 12);
    const top = Math.min(clientY, window.innerHeight - rect.height - 12);
    menu.style.left = `${Math.max(8, left)}px`;
    menu.style.top = `${Math.max(8, top)}px`;
}

function renderStickerGrids() {
    for (const target of ['room', 'private']) {
        const grid = el(`#${target}-sticker-grid`);
        if (!grid) continue;
        grid.replaceChildren();

        const createBtn = document.createElement('button');
        createBtn.type = 'button';
        createBtn.className = 'sticker-create-tile';
        createBtn.setAttribute('aria-label', 'Buat stiker baru');
        createBtn.innerHTML = `
            <span class="sticker-create-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M12 5v14"/><path d="M5 12h14"/></svg>
            </span>
            <span>Buat</span>
        `;
        createBtn.addEventListener('click', () => {
            stickerState.activeTarget = target;
            closeAllStickerPickers();
            el('#sticker-image-input')?.click();
        });
        grid.append(createBtn);

        for (const sticker of stickerState.list) {
            const tile = document.createElement('button');
            tile.type = 'button';
            tile.className = 'sticker-tile';
            tile.title = 'Klik untuk kirim · Klik kanan / tahan untuk edit';

            const img = document.createElement('img');
            img.src = sticker.dataUrl;
            img.alt = 'Stiker';
            tile.append(img);

            let longPressTimer = null;
            let longPressed = false;

            tile.addEventListener('pointerdown', (event) => {
                if (event.button === 2) return;
                longPressed = false;
                longPressTimer = setTimeout(() => {
                    longPressed = true;
                    showStickerContextMenu(sticker.id, event.clientX, event.clientY);
                }, 500);
            });

            const cancelLongPress = () => {
                if (longPressTimer) {
                    clearTimeout(longPressTimer);
                    longPressTimer = null;
                }
            };

            tile.addEventListener('pointerup', cancelLongPress);
            tile.addEventListener('pointerleave', cancelLongPress);
            tile.addEventListener('pointercancel', cancelLongPress);

            tile.addEventListener('contextmenu', (event) => {
                event.preventDefault();
                event.stopPropagation();
                cancelLongPress();
                showStickerContextMenu(sticker.id, event.clientX, event.clientY);
            });

            tile.addEventListener('click', () => {
                if (longPressed) {
                    longPressed = false;
                    return;
                }
                closeAllStickerPickers();
                void sendStickerMessage(target, sticker);
            });

            grid.append(tile);
        }
    }
}

async function sendStickerMessage(target, sticker) {
    const message = {
        id: crypto.randomUUID(),
        user_id: state.user.id,
        user_name: state.user.name,
        body: '[Stiker]',
        kind: 'sticker',
        sticker: {
            id: sticker.id,
            dataUrl: sticker.dataUrl,
        },
        created_at: new Date().toISOString(),
    };

    if (target === 'private') {
        const user = state.selectedPrivateUser;
        if (!user) return;
        const peer = state.privateChatPeers.get(String(user.id));
        if (peer?.channel?.readyState !== 'open') {
            showToast('Koneksi P2P belum siap. Tunggu sebentar.', true);
            return;
        }
        try {
            peer.channel.send(JSON.stringify({ type: 'private.chat.message', message }));
            if (!state.privateMessages.has(message.id)) {
                state.privateMessages.add(message.id);
                state.privateMessageHistory.push(message);
                state.privateMessageHistory = state.privateMessageHistory.slice(-100);
                renderPrivateMessage(message);
                savePrivateMessages();
            }
        } catch (error) {
            showToast(`Stiker gagal dikirim: ${error.message}`, true);
        }
        return;
    }

    if (!state.room) return;
    const recipientIds = [...state.onlineUsers.keys()]
        .filter((userId) => userId !== String(state.user.id));
    if (!recipientIds.length) {
        addChatMessage(message);
        return;
    }
    const recipients = recipientIds.map((userId) => state.chatPeers.get(userId));
    if (recipients.some((peer) => peer?.channel?.readyState !== 'open')) {
        showToast('Koneksi P2P room belum siap.', true);
        return;
    }
    try {
        const frame = JSON.stringify({ type: 'chat.message', message });
        for (const peer of recipients) peer.channel.send(frame);
        addChatMessage(message);
    } catch (error) {
        showToast(`Stiker gagal dikirim: ${error.message}`, true);
    }
}

function loadImageElement(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Gambar gagal dimuat.'));
        img.src = src;
    });
}

function renderStickerCanvas(targetCanvas = el('#sticker-editor-canvas')) {
    if (!targetCanvas) return;
    const ctx = targetCanvas.getContext('2d');
    const size = targetCanvas.width;
    const ed = stickerState.editor;
    ctx.clearRect(0, 0, size, size);

    ctx.save();
    const radius = size * 0.11;
    ctx.beginPath();
    ctx.moveTo(radius, 0);
    ctx.arcTo(size, 0, size, size, radius);
    ctx.arcTo(size, size, 0, size, radius);
    ctx.arcTo(0, size, 0, 0, radius);
    ctx.arcTo(0, 0, size, 0, radius);
    ctx.closePath();
    ctx.clip();

    if (ed.baseImage) {
        const img = ed.baseImage;
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        const x = (size - w) / 2;
        const y = (size - h) / 2;
        ctx.drawImage(img, x, y, w, h);
    }

    const drawList = ed.currentStroke ? [...ed.strokes, ed.currentStroke] : ed.strokes;
    for (const stroke of drawList) {
        if (!stroke.points.length) continue;
        ctx.save();
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.size * (size / 512);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x * (size / 512), stroke.points[0].y * (size / 512));
        for (let i = 1; i < stroke.points.length; i += 1) {
            ctx.lineTo(stroke.points[i].x * (size / 512), stroke.points[i].y * (size / 512));
        }
        if (stroke.points.length === 1) {
            ctx.lineTo(stroke.points[0].x * (size / 512) + 0.1, stroke.points[0].y * (size / 512));
        }
        ctx.stroke();
        ctx.restore();
    }

    if (ed.text.value.trim()) {
        ctx.save();
        const fontSize = ed.text.size * (size / 512);
        ctx.font = `700 ${fontSize}px 'Segoe UI', Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineWidth = Math.max(4, fontSize * 0.14);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
        ctx.fillStyle = ed.text.color;
        const tx = ed.text.x * (size / 512);
        const ty = ed.text.y * (size / 512);
        ctx.strokeText(ed.text.value, tx, ty, size - 40);
        ctx.fillText(ed.text.value, tx, ty, size - 40);
        ctx.restore();
    }

    ctx.restore();
}

function setStickerEditorTool(tool) {
    stickerState.editor.tool = tool;
    const drawTab = el('#sticker-tab-draw');
    const textTab = el('#sticker-tab-text');
    const drawPanel = el('#sticker-panel-draw');
    const textPanel = el('#sticker-panel-text');
    const isDraw = tool === 'draw';

    drawTab?.classList.toggle('is-active', isDraw);
    textTab?.classList.toggle('is-active', !isDraw);
    drawTab?.setAttribute('aria-selected', String(isDraw));
    textTab?.setAttribute('aria-selected', String(!isDraw));
    if (drawPanel) drawPanel.hidden = !isDraw;
    if (textPanel) textPanel.hidden = isDraw;
}

function renderStickerColorSwatches(containerId, currentColor, onSelect) {
    const container = el(containerId);
    if (!container) return;
    container.replaceChildren();
    for (const color of STICKER_COLORS) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `sticker-swatch${color === currentColor ? ' is-selected' : ''}`;
        btn.style.background = color;
        btn.setAttribute('aria-label', `Warna ${color}`);
        btn.addEventListener('click', () => {
            onSelect(color);
            renderStickerColorSwatches(containerId, color, onSelect);
        });
        container.append(btn);
    }
}

async function openStickerEditor({ baseDataUrl, editingSticker = null }) {
    try {
        const img = await loadImageElement(baseDataUrl);
        const ed = stickerState.editor;
        ed.editingId = editingSticker?.id ?? null;
        ed.baseDataUrl = baseDataUrl;
        ed.baseImage = img;
        ed.strokes = editingSticker?.strokes ? JSON.parse(JSON.stringify(editingSticker.strokes)) : [];
        ed.currentStroke = null;
        ed.text = editingSticker?.text
            ? { ...editingSticker.text }
            : { value: '', color: '#ffffff', size: 46, x: 256, y: 420 };
        ed.drawColor = '#ffffff';
        ed.drawSize = 10;

        if (el('#sticker-editor-title')) {
            el('#sticker-editor-title').textContent = editingSticker ? 'Edit Stiker' : 'Buat Stiker';
        }
        if (el('#sticker-text-input')) el('#sticker-text-input').value = ed.text.value;
        if (el('#sticker-text-size')) el('#sticker-text-size').value = String(ed.text.size);
        if (el('#sticker-brush-size')) el('#sticker-brush-size').value = String(ed.drawSize);

        renderStickerColorSwatches('#sticker-draw-colors', ed.drawColor, (c) => {
            ed.drawColor = c;
        });
        renderStickerColorSwatches('#sticker-text-colors', ed.text.color, (c) => {
            ed.text.color = c;
            renderStickerCanvas();
        });

        setStickerEditorTool('draw');
        renderStickerCanvas();
        el('#sticker-editor-dialog')?.showModal();
    } catch (error) {
        showToast(error.message || 'Gagal membuka gambar stiker.', true);
    }
}

function exportStickerDataUrl() {
    const out = document.createElement('canvas');
    out.width = 256;
    out.height = 256;
    renderStickerCanvas(out);
    const webp = out.toDataURL('image/webp', 0.86);
    if (webp.startsWith('data:image/webp')) return webp;
    return out.toDataURL('image/png');
}

function openStickerPreview(sticker) {
    const dialog = el('#sticker-preview-dialog');
    const img = el('#sticker-preview-img');
    const favBtn = el('#sticker-add-favorite');
    const note = el('#sticker-preview-note');
    if (!dialog || !img || !favBtn) return;

    stickerState.previewSticker = sticker;
    img.src = sticker.dataUrl;

    const alreadySaved = stickerState.list.some((item) => item.dataUrl === sticker.dataUrl || item.id === sticker.id);
    favBtn.disabled = alreadySaved;
    favBtn.textContent = alreadySaved ? 'Sudah di Favorit' : 'Tambahkan ke Favorit';
    if (note) {
        note.textContent = alreadySaved
            ? 'Stiker ini sudah ada di daftar stiker favoritmu.'
            : 'Simpan stiker ini ke daftar favorit agar bisa dipakai kapan saja.';
    }
    dialog.showModal();
}

function bindStickerSystem() {
    renderStickerGrids();

    for (const target of ['room', 'private']) {
        const btn = el(`#${target}-sticker-button`);
        const picker = el(`#${target}-sticker-picker`);
        if (!btn || !picker) continue;

        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            const isOpen = !picker.hidden;
            closeAllAttachMenus();
            if (!isOpen) {
                stickerState.activeTarget = target;
                picker.hidden = false;
                btn.setAttribute('aria-expanded', 'true');
            }
        });
    }

    el('#sticker-image-input')?.addEventListener('change', (event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            showToast('Pilih file gambar (PNG, JPG, WebP, dll).', true);
            return;
        }
        const reader = new FileReader();
        reader.onload = () => {
            if (typeof reader.result === 'string') {
                void openStickerEditor({ baseDataUrl: reader.result });
            }
        };
        reader.readAsDataURL(file);
    });

    el('#sticker-ctx-edit')?.addEventListener('click', () => {
        const sticker = stickerState.list.find((item) => item.id === stickerState.contextStickerId);
        hideStickerContextMenu();
        closeAllStickerPickers();
        if (!sticker) return;
        void openStickerEditor({
            baseDataUrl: sticker.baseDataUrl || sticker.dataUrl,
            editingSticker: sticker,
        });
    });

    el('#sticker-ctx-delete')?.addEventListener('click', () => {
        const id = stickerState.contextStickerId;
        hideStickerContextMenu();
        if (!id) return;
        stickerState.list = stickerState.list.filter((item) => item.id !== id);
        saveStickers();
        renderStickerGrids();
        showToast('Stiker dihapus.');
    });

    el('#sticker-tab-draw')?.addEventListener('click', () => setStickerEditorTool('draw'));
    el('#sticker-tab-text')?.addEventListener('click', () => setStickerEditorTool('text'));

    el('#sticker-brush-size')?.addEventListener('input', (event) => {
        stickerState.editor.drawSize = Number(event.currentTarget.value) || 10;
    });

    el('#sticker-undo-draw')?.addEventListener('click', () => {
        stickerState.editor.strokes.pop();
        renderStickerCanvas();
    });

    el('#sticker-clear-draw')?.addEventListener('click', () => {
        stickerState.editor.strokes = [];
        renderStickerCanvas();
    });

    el('#sticker-text-input')?.addEventListener('input', (event) => {
        stickerState.editor.text.value = event.currentTarget.value;
        renderStickerCanvas();
    });

    el('#sticker-text-size')?.addEventListener('input', (event) => {
        stickerState.editor.text.size = Number(event.currentTarget.value) || 46;
        renderStickerCanvas();
    });

    const canvas = el('#sticker-editor-canvas');
    if (canvas) {
        const getCanvasPoint = (event) => {
            const rect = canvas.getBoundingClientRect();
            return {
                x: ((event.clientX - rect.left) / rect.width) * 512,
                y: ((event.clientY - rect.top) / rect.height) * 512,
            };
        };

        canvas.addEventListener('pointerdown', (event) => {
            canvas.setPointerCapture(event.pointerId);
            const pt = getCanvasPoint(event);
            const ed = stickerState.editor;
            if (ed.tool === 'draw') {
                ed.currentStroke = {
                    color: ed.drawColor,
                    size: ed.drawSize,
                    points: [pt],
                };
                renderStickerCanvas();
            } else if (ed.text.value.trim()) {
                ed.draggingText = true;
                ed.dragOffsetX = pt.x - ed.text.x;
                ed.dragOffsetY = pt.y - ed.text.y;
            }
        });

        canvas.addEventListener('pointermove', (event) => {
            const ed = stickerState.editor;
            const pt = getCanvasPoint(event);
            if (ed.tool === 'draw' && ed.currentStroke) {
                ed.currentStroke.points.push(pt);
                renderStickerCanvas();
            } else if (ed.tool === 'text' && ed.draggingText) {
                ed.text.x = Math.max(40, Math.min(472, pt.x - ed.dragOffsetX));
                ed.text.y = Math.max(40, Math.min(472, pt.y - ed.dragOffsetY));
                renderStickerCanvas();
            }
        });

        const endPointer = () => {
            const ed = stickerState.editor;
            if (ed.currentStroke) {
                ed.strokes.push(ed.currentStroke);
                ed.currentStroke = null;
                renderStickerCanvas();
            }
            ed.draggingText = false;
        };

        canvas.addEventListener('pointerup', endPointer);
        canvas.addEventListener('pointercancel', endPointer);
    }

    const editorDialog = el('#sticker-editor-dialog');
    el('#close-sticker-editor')?.addEventListener('click', () => editorDialog?.close());
    el('#cancel-sticker-editor')?.addEventListener('click', () => editorDialog?.close());
    editorDialog?.addEventListener('click', (event) => {
        if (event.target === editorDialog) editorDialog.close();
    });

    el('#save-sticker-editor')?.addEventListener('click', () => {
        const ed = stickerState.editor;
        const dataUrl = exportStickerDataUrl();
        if (ed.editingId) {
            const idx = stickerState.list.findIndex((item) => item.id === ed.editingId);
            if (idx >= 0) {
                stickerState.list[idx] = {
                    ...stickerState.list[idx],
                    dataUrl,
                    baseDataUrl: ed.baseDataUrl,
                    strokes: JSON.parse(JSON.stringify(ed.strokes)),
                    text: { ...ed.text },
                };
            }
            showToast('Stiker diperbarui dan tersedia di semua chat.');
        } else {
            stickerState.list.unshift({
                id: crypto.randomUUID(),
                dataUrl,
                baseDataUrl: ed.baseDataUrl,
                strokes: JSON.parse(JSON.stringify(ed.strokes)),
                text: { ...ed.text },
                createdAt: Date.now(),
            });
            showToast('Stiker dibuat dan bisa digunakan di room serta semua chat pribadi.');
        }
        saveStickers();
        renderStickerGrids();
        editorDialog?.close();
    });

    const previewDialog = el('#sticker-preview-dialog');
    el('#close-sticker-preview')?.addEventListener('click', () => previewDialog?.close());
    el('#sticker-preview-close')?.addEventListener('click', () => previewDialog?.close());
    previewDialog?.addEventListener('click', (event) => {
        if (event.target === previewDialog) previewDialog.close();
    });
    el('#sticker-add-favorite')?.addEventListener('click', () => {
        const st = stickerState.previewSticker;
        if (!st) return;
        if (!stickerState.list.some((item) => item.dataUrl === st.dataUrl)) {
            stickerState.list.unshift({
                id: st.id || crypto.randomUUID(),
                dataUrl: st.dataUrl,
                baseDataUrl: st.dataUrl,
                strokes: [],
                text: { value: '', color: '#ffffff', size: 46, x: 256, y: 420 },
                createdAt: Date.now(),
            });
            saveStickers();
            renderStickerGrids();
        }
        previewDialog?.close();
        showToast('Stiker ditambahkan ke favorit dan tersedia di semua chat.');
    });

    document.addEventListener('click', (event) => {
        if (!event.target.closest('.sticker-wrapper') && !event.target.closest('#sticker-context-menu')) {
            closeAllStickerPickers();
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            closeAllStickerPickers();
        }
    });
}

bindEvents();
applyTheme(preferredTheme());
initializeApp();
