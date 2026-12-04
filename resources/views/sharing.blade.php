
<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#ffffff">
    <link rel="icon" type="image/png" sizes="32x32" href="{{ asset('images/favicon-32.png') }}">
    <link rel="icon" type="image/png" sizes="192x192" href="{{ asset('images/favicon-192.png') }}">
    <link rel="apple-touch-icon" sizes="180x180" href="{{ asset('images/favicon-180.png') }}">
    <title>NonovShare | Berbagi File Langsung</title>
    <script>
        // Terapkan tema sebelum render agar tidak berkedip putih.
        (function () {
            try {
                var saved = localStorage.getItem('sharing-theme-v1');
                var dark = saved
                    ? saved === 'dark'
                    : window.matchMedia('(prefers-color-scheme: dark)').matches;
                document.documentElement.dataset.theme = dark ? 'dark' : 'light';
            } catch (e) {
                document.documentElement.dataset.theme = 'light';
            }
        })();
    </script>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Audiowide&display=swap" rel="stylesheet">
    @vite(['resources/css/app.css', 'resources/js/app.js'])
</head>
<body>
    <div id="page-loader" class="page-loader">
        <div class="loader-content">
            <img class="loader-brand-img" src="{{ asset('images/logo-ikon.png') }}" width="84" height="84" alt="" aria-hidden="true" style="background:none;border:0;border-radius:0;padding:0;"
>
            <h2 class="audiowide-regular">NonovShare</h2>
            <p>Menyiapkan koneksi berbagi...</p>
            <div class="loader-progress">
                <div class="loader-progress-bar"></div>
            </div>
        </div>
    </div>

    <header class="topbar">
        <div class="topbar-inner">
            <a class="brand" href="/" aria-label="NonovShare - beranda">
                <img class="brand-logo" width="43" height="43" src="{{ asset('images/logo-ikon.png') }}" alt="" aria-hidden="true">
                <span class="audiowide-regular">NonovShare</span>
            </a>

            <div class="topbar-meta">
                <span id="public-ip" class="secure-pill public-ip-pill" aria-live="polite">
                    IP publik sedang diperiksa...
                </span>

                <button
                    id="theme-toggle"
                    class="theme-toggle"
                    type="button"
                    title="Ganti tema terang/gelap"
                    aria-label="Ganti tema terang/gelap"
                    aria-pressed="false"
                ><span id="theme-icon" aria-hidden="true">☾</span></button>

                <button
                    id="top-user"
                    class="top-user"
                    type="button"
                    title="Ubah username"
                    aria-label="Ubah username"
                ></button>
            </div>
        </div>
    </header>

    <div class="page-shell">
        <main>
            <section id="workspace" class="workspace">
                <div class="welcome-row">
                    <div>
                        <span class="eyebrow">BERBAGI LANGSUNG</span>
                        <h1>Kirim file tanpa<br><span>unggah ke cloud</span></h1>
                    </div>
                </div>

                <div class="main-grid">
                    <aside class="room-sidebar">
                        <div class="sidebar-heading">
                            <div>
                                <span class="eyebrow">RUANGMU</span>
                                <h2>Tempat berbagi</h2>
                            </div>
                            <span class="sidebar-icon">▦</span>
                        </div>

                        <form id="create-room-form" class="room-action-card">
                            <div class="room-create-heading">
                                <span class="action-icon create-icon">＋</span>
                                <div class="action-copy">
                                    <strong>Buat room baru</strong>
                                    <span>Atur nama sebelum mengundang teman.</span>
                                </div>
                            </div>

                            <label class="room-name-field" for="room-name">
                                <span>Nama room</span>
                                <input
                                    id="room-name"
                                    name="room_name"
                                    type="text"
                                    maxlength="40"
                                    autocomplete="off"
                                    placeholder="Contoh: NonovShare1"
                                    required
                                >
                            </label>

                            <button class="button button-primary room-create-button" type="submit">
                                Buat room
                            </button>
                        </form>

                        <form id="join-room-form" class="join-form">
                            <label for="room-code">Punya kode room?</label>
                            <div class="join-input-row">
                                <input
                                    id="room-code"
                                    name="room_id"
                                    type="text"
                                    maxlength="45"
                                    autocomplete="off"
                                    placeholder="Masukkan Kode Room"
                                    required
                                >
                                <button class="button button-outline button-small" type="submit">
                                    Gabung
                                </button>
                            </div>
                            <div class="qr-join-actions">
                                <button id="scan-room-qr" class="button button-outline button-small" type="button">
                                    Pindai QR
                                </button>
                                <button id="upload-room-qr" class="button button-outline button-small" type="button">
                                    Upload foto QR
                                </button>
                                <input id="room-qr-file" type="file" accept="image/*" hidden>
                            </div>
                        </form>

                        <div class="recent-heading">
                            <span>Room Aktif</span>
                            <span class="recent-count" id="room-count">0</span>
                        </div>

                        <div id="recent-rooms" class="recent-rooms">
                            <p class="empty-note">
                                Room yang sedang kamu ikuti akan tampil di sini.
                            </p>
                        </div>

                        <div class="recent-heading room-history-heading">
                            <span>Riwayat Room</span>
                            <span class="recent-count" id="recent-room-history-count">0</span>
                        </div>

                        <div id="room-history" class="recent-rooms">
                            <p class="empty-note">
                                Room yang kamu tinggalkan akan tampil di sini selama 5 menit.
                            </p>
                        </div>

                        <div class="recent-heading private-users-heading">
                            <span>Pengguna satu jaringan</span>
                            <span class="recent-count" id="private-online-count">0</span>
                        </div>

                        <div id="private-online-users" class="private-online-users">
                            <p class="empty-note">Memeriksa pengguna online...</p>
                        </div>

                        <div class="recent-heading private-history-heading">
                            <span>Riwayat koneksi</span>
                            <span class="recent-count" id="private-history-count">0</span>
                        </div>

                        <div id="private-connection-history" class="private-online-users">
                            <p class="empty-note">Belum ada riwayat koneksi.</p>
                        </div>
                    </aside>

                    <section class="room-panel">
                        <div id="room-empty" class="room-empty">
                            <div class="empty-illustration" aria-hidden="true">
                                <span>↗</span>
                            </div>
                            <span class="eyebrow">BELUM ADA ROOM AKTIF</span>
                            <h2>Siap berbagi?</h2>
                            <p>
                                Buat room atau gabung dengan kode undangan untuk mengirim
                                pesan dan file antaruser.
                            </p>
                        </div>

                        <div id="active-room" class="active-room" hidden>
                            <div class="room-header">
                                <div class="room-title-block">
                                    <span class="room-live">
                                        <span></span> ROOM AKTIF
                                    </span>
                                    <h2 id="active-room-name">Room</h2>
                                    <span class="room-code">
                                        Kode <strong id="active-room-code"></strong>
                                    </span>
                                </div>

                                <div class="room-actions">
                                    <button
                                        id="copy-invite"
                                        class="button button-outline button-small"
                                        type="button"
                                        disabled
                                    >
                                        ⧉ <span>Salin undangan</span>
                                    </button>

                                    <button
                                        id="show-qr"
                                        class="button button-outline button-small"
                                        type="button"
                                        disabled
                                    >
                                        ▦ <span>QR</span>
                                    </button>

                                    <button
                                        id="leave-room"
                                        class="button button-quiet button-small"
                                        type="button"
                                    >
                                        Keluar room
                                    </button>
                                </div>
                            </div>

                            <div id="room-status" class="room-status" aria-live="polite">
                                <span class="status-pulse"></span>
                                <span>Menyiapkan koneksi P2P…</span>
                            </div>

                            <div class="room-content">
                                <aside class="members-panel">
                                    <div class="section-heading">
                                        <div>
                                            <span class="eyebrow">HADIR DI ROOM</span>
                                            <h3>Orang-orang</h3>
                                        </div>
                                        <span id="online-count" class="online-count">0</span>
                                    </div>

                                    <div id="online-members" class="online-members"></div>

                                    <div class="section-heading room-history-heading">
                                        <div>
                                            <span class="eyebrow">RIWAYAT KONEKSI</span>
                                        </div>
                                        <span id="room-history-count" class="online-count">0</span>
                                    </div>
                                    <div id="room-connection-history" class="online-members">
                                        <p class="empty-note">Belum ada riwayat koneksi.</p>
                                    </div>

                                    <div class="peer-note">
                                        <span class="peer-note-icon">⌁</span>
                                        <p>
                                            Pesan dan file dikirim langsung antar-browser.
                                            Hanya peserta dengan IP publik sama yang dapat
                                            terhubung. Firewall/NAT masih dapat menghalangi P2P.
                                        </p>
                                    </div>
                                </aside>

                                <div class="conversation-panel">
                                    <div class="section-heading conversation-heading">
                                        <div>
                                            <span class="eyebrow">PESAN ROOM</span>
                                            <h3>Percakapan</h3>
                                        </div>
                                    </div>

                                    <div
                                        id="chat-messages"
                                        class="chat-messages"
                                        role="log"
                                        aria-live="polite"
                                        aria-relevant="additions"
                                    >
                                        <div class="chat-empty">
                                            Belum ada pesan. Sapa temanmu dulu 👋
                                        </div>
                                    </div>

                                    <div id="room-typing-indicator" class="typing-indicator" aria-live="polite" hidden>
                                        <span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span>
                                        <span class="typing-label"></span>
                                    </div>

                                    <p class="chat-local-note">
                                        Pesan dikirim P2P. Riwayat hanya tersimpan lokal di browser ini.
                                    </p>

                                    <form id="chat-form" class="chat-form">
                                        <div class="attach-wrapper">
                                            <button
                                                id="room-attach-button"
                                                class="attach-button"
                                                type="button"
                                                aria-label="Lampirkan file atau kamera"
                                                aria-expanded="false"
                                                aria-controls="room-attach-menu"
                                                title="Lampirkan"
                                            >
                                                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>
                                            </button>

                                            <div id="room-attach-menu" class="attach-menu" role="menu" hidden>
                                                <button
                                                    type="button"
                                                    class="attach-option"
                                                    role="menuitem"
                                                    data-attach-action="file"
                                                    data-attach-target="room"
                                                >
                                                    <span class="attach-option-icon is-file" aria-hidden="true">
                                                        <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M12 18v-6"/><path d="m9 15 3-3 3 3"/></svg>
                                                    </span>
                                                    <span>Upload file</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    class="attach-option"
                                                    role="menuitem"
                                                    data-attach-action="camera"
                                                    data-attach-target="room"
                                                >
                                                    <span class="attach-option-icon is-camera" aria-hidden="true">
                                                        <svg viewBox="0 0 24 24"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/><circle cx="12" cy="13" r="3.5"/></svg>
                                                    </span>
                                                    <span>Buka kamera</span>
                                                </button>
                                            </div>
                                        </div>

                                        <div class="sticker-wrapper">
                                            <button
                                                id="room-sticker-button"
                                                class="sticker-button"
                                                type="button"
                                                aria-label="Stiker"
                                                aria-expanded="false"
                                                aria-controls="room-sticker-picker"
                                                title="Stiker"
                                            >
                                                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 4H7a4 4 0 0 0-4 4v8a4 4 0 0 0 4 4h1"/><path d="M19 14V9a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v7a4 4 0 0 0 4 4h5l5-6Z"/><path d="M14 20v-4a2 2 0 0 1 2-2h3"/></svg>
                                            </button>

                                            <div id="room-sticker-picker" class="sticker-picker" hidden>
                                                <div class="sticker-picker-header">
                                                    <strong>Stiker</strong>
                                                    <small>Klik kanan / tahan untuk edit</small>
                                                </div>
                                                <div id="room-sticker-grid" class="sticker-grid"></div>
                                            </div>
                                        </div>

                                        <input
                                            id="chat-input"
                                            name="body"
                                            type="text"
                                            maxlength="2000"
                                            autocomplete="off"
                                            placeholder="Tulis pesan..."
                                            required
                                        >
                                        <button
                                            id="room-voice-button"
                                            class="voice-button"
                                            type="button"
                                            aria-label="Rekam voice note"
                                            title="Rekam voice note"
                                        >
                                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 11a7 7 0 0 1-14 0"/><path d="M12 18v3"/></svg>
                                        </button>
                                        <div id="room-voice-recorder" class="voice-recorder" hidden>
                                            <span class="voice-recorder-dot" aria-hidden="true"></span>
                                            <span id="room-voice-timer" class="voice-recorder-time">0:00</span>
                                            <span class="voice-recorder-hint">Merekam · maks. 2 menit</span>
                                            <button id="room-voice-cancel" class="button button-quiet button-small" type="button">Batal</button>
                                            <button id="room-voice-send" class="button button-primary button-small" type="button">Kirim</button>
                                        </div>
                                        <button
                                            id="room-send-button"
                                            class="send-button"
                                            type="submit"
                                            aria-label="Kirim pesan"
                                            hidden
                                        >
                                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
                                        </button>
                                    </form>
                                </div>
                            </div>

                            <section id="transfer-section" class="transfer-section" hidden>
                                <div id="transfers-list" class="transfers-list"></div>
                            </section>
                        </div>

                        <!-- CHAT PRIBADI BERADA DI LUAR ACTIVE ROOM -->
                        <section id="private-chat-panel" class="private-chat-panel" hidden>
                            <div class="private-chat-header">
                                <div>
                                    <span class="eyebrow">
                                        CHAT PRIBADI · SATU IP PUBLIK
                                    </span>
                                    <h2 id="private-chat-title">Percakapan pribadi</h2>
                                    <span id="private-chat-status" aria-live="polite">
                                        Menunggu koneksi P2P
                                    </span>
                                </div>

                                <div class="private-chat-actions">
                                    <button
                                        id="private-voice-call"
                                        class="button button-outline button-small call-start-button"
                                        type="button"
                                        title="Panggilan suara"
                                    >
                                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z"/></svg>
                                        <span>Telepon</span>
                                    </button>

                                    <button
                                        id="private-video-call"
                                        class="button button-outline button-small call-start-button"
                                        type="button"
                                        title="Video call"
                                    >
                                        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4V8Z"/></svg>
                                        <span>Video</span>
                                    </button>

                                    <button
                                        id="end-private-chat"
                                        class="button button-outline button-small private-end-button"
                                        type="button"
                                        hidden
                                    >
                                        Akhiri chat
                                    </button>

                                    <button
                                        id="close-private-chat"
                                        class="button button-outline button-small close-chat-button"
                                        type="button"
                                        aria-label="Tutup chat"
                                        title="Tutup chat"
                                    >
                                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
                                    </button>
                                </div>
                            </div>

                            <div
                                id="private-chat-messages"
                                class="chat-messages private-chat-messages"
                                role="log"
                                aria-live="polite"
                            >
                                <div class="chat-empty">
                                    Belum ada pesan pribadi. Mulai percakapan.
                                </div>
                            </div>

                            <div id="private-typing-indicator" class="typing-indicator" aria-live="polite" hidden>
                                <span class="typing-dots" aria-hidden="true"><span></span><span></span><span></span></span>
                                <span class="typing-label"></span>
                            </div>

                            <p class="chat-local-note">
                            Pesan dan file dikirim langsung melalui WebRTC.
                            Riwayat pesan tersimpan di browser ini.
                        </p>

                        <div id="private-file-section" class="private-file-section" hidden>
                            <input
                                id="private-file-input"
                                type="file"
                                hidden
                            >

                            <div
                                id="private-file-transfers"
                                class="private-file-transfers"
                            ></div>
                        </div>

                            <form id="private-chat-form" class="chat-form">
                                <div class="attach-wrapper">
                                    <button
                                        id="private-attach-button"
                                        class="attach-button"
                                        type="button"
                                        aria-label="Lampirkan file atau kamera"
                                        aria-expanded="false"
                                        aria-controls="private-attach-menu"
                                        title="Lampirkan"
                                    >
                                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>
                                    </button>

                                    <div id="private-attach-menu" class="attach-menu" role="menu" hidden>
                                        <button
                                            type="button"
                                            class="attach-option"
                                            role="menuitem"
                                            data-attach-action="file"
                                            data-attach-target="private"
                                        >
                                            <span class="attach-option-icon is-file" aria-hidden="true">
                                                <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M12 18v-6"/><path d="m9 15 3-3 3 3"/></svg>
                                            </span>
                                            <span>Upload file</span>
                                        </button>
                                        <button
                                            type="button"
                                            class="attach-option"
                                            role="menuitem"
                                            data-attach-action="camera"
                                            data-attach-target="private"
                                        >
                                            <span class="attach-option-icon is-camera" aria-hidden="true">
                                                <svg viewBox="0 0 24 24"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/><circle cx="12" cy="13" r="3.5"/></svg>
                                            </span>
                                            <span>Buka kamera</span>
                                        </button>
                                    </div>
                                </div>

                                <div class="sticker-wrapper">
                                    <button
                                        id="private-sticker-button"
                                        class="sticker-button"
                                        type="button"
                                        aria-label="Stiker"
                                        aria-expanded="false"
                                        aria-controls="private-sticker-picker"
                                        title="Stiker"
                                    >
                                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 4H7a4 4 0 0 0-4 4v8a4 4 0 0 0 4 4h1"/><path d="M19 14V9a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v7a4 4 0 0 0 4 4h5l5-6Z"/><path d="M14 20v-4a2 2 0 0 1 2-2h3"/></svg>
                                    </button>

                                    <div id="private-sticker-picker" class="sticker-picker" hidden>
                                        <div class="sticker-picker-header">
                                            <strong>Stiker</strong>
                                            <small>Klik kanan / tahan untuk edit</small>
                                        </div>
                                        <div id="private-sticker-grid" class="sticker-grid"></div>
                                    </div>
                                </div>

                                <input
                                    id="private-chat-input"
                                    name="body"
                                    type="text"
                                    maxlength="2000"
                                    autocomplete="off"
                                    placeholder="Tulis pesan pribadi..."
                                    required
                                >

                                <button
                                    id="private-voice-button"
                                    class="voice-button"
                                    type="button"
                                    aria-label="Rekam voice note"
                                    title="Rekam voice note"
                                >
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 11a7 7 0 0 1-14 0"/><path d="M12 18v3"/></svg>
                                </button>

                                <div id="private-voice-recorder" class="voice-recorder" hidden>
                                    <span class="voice-recorder-dot" aria-hidden="true"></span>
                                    <span id="private-voice-timer" class="voice-recorder-time">0:00</span>
                                    <span class="voice-recorder-hint">Merekam · maks. 2 menit</span>
                                    <button id="private-voice-cancel" class="button button-quiet button-small" type="button">Batal</button>
                                    <button id="private-voice-send" class="button button-primary button-small" type="button">Kirim</button>
                                </div>

                                <button
                                    id="private-send-button"
                                    class="send-button"
                                    type="submit"
                                    aria-label="Kirim pesan pribadi"
                                    hidden
                                >
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
                                </button>
                            </form>
                        </section>

                        <section id="camera-panel" class="camera-panel" aria-label="Kamera" hidden>
                            <div class="camera-stage-full">
                                <button
                                    id="close-camera"
                                    class="camera-close-btn"
                                    type="button"
                                    aria-label="Tutup kamera"
                                    title="Tutup kamera"
                                >
                                    ×
                                </button>

                                <div id="camera-rec-badge" class="camera-rec-badge" hidden>
                                    <span class="camera-rec-dot" aria-hidden="true"></span>
                                    <span id="camera-rec-timer">0:00</span>
                                </div>

                                <video id="camera-preview" class="camera-preview" autoplay playsinline muted></video>
                                <img id="camera-snapshot" class="camera-snapshot" alt="Pratinjau foto" hidden>
                                <video id="camera-video-playback" class="camera-video-playback" controls playsinline hidden></video>

                                <p id="camera-error" class="camera-error" aria-live="polite" hidden></p>
                            </div>

                            <aside class="camera-sidebar">
                                <div class="camera-mode-switch" role="tablist" aria-label="Mode kamera">
                                    <button
                                        id="camera-mode-photo"
                                        class="camera-mode-btn is-active"
                                        type="button"
                                        role="tab"
                                        aria-selected="true"
                                    >
                                        Foto
                                    </button>
                                    <button
                                        id="camera-mode-video"
                                        class="camera-mode-btn"
                                        type="button"
                                        role="tab"
                                        aria-selected="false"
                                    >
                                        Video
                                    </button>
                                </div>

                                <div class="camera-sidebar-controls">
                                    <button
                                        id="camera-action-button"
                                        class="camera-shutter-btn"
                                        type="button"
                                        aria-label="Ambil foto"
                                        title="Ambil foto"
                                    >
                                        <span class="camera-shutter-inner"></span>
                                    </button>

                                    <button
                                        id="camera-switch"
                                        class="camera-side-btn"
                                        type="button"
                                        aria-label="Balik kamera"
                                        title="Balik kamera"
                                    >
                                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 19H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/><path d="M13 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5"/><circle cx="12" cy="12" r="3"/><path d="m18 22-3-3 3-3"/><path d="m6 2 3 3-3 3"/></svg>
                                    </button>

                                    <button
                                        id="camera-mirror"
                                        class="camera-side-btn is-active"
                                        type="button"
                                        aria-pressed="true"
                                        aria-label="Balik horizontal (mirror)"
                                        title="Balik horizontal (mirror)"
                                    >
                                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18"/><path d="m8 7-5 5 5 5V7Z"/><path d="m16 7 5 5-5 5V7Z"/></svg>
                                    </button>
                                </div>

                                <div id="camera-review-controls" class="camera-review-controls" hidden>
                                    <button id="camera-retake" class="button button-outline button-small" type="button">
                                        Ulangi
                                    </button>
                                    <button id="camera-send" class="button button-primary button-small" type="button">
                                        Kirim
                                    </button>
                                </div>
                            </aside>
                        </section>
                    </section>
                </div>
            </section>
        </main>

        <footer class="page-footer">
            <span>
                NonovShare
                <span>Berbagi file langsung, tanpa unggah ke cloud.</span>
            </span>
            <span class="footer-tech">
                WebRTC <i>·</i> Ably Realtime <i>·</i> HTTPS
            </span>
        </footer>
    </div>

    <dialog id="qr-dialog" class="qr-dialog">
        <div class="qr-dialog-card">
            <button
                id="close-qr"
                class="dialog-close"
                type="button"
                aria-label="Tutup"
            >
                ×
            </button>

            <span class="eyebrow">UNDANG TEMAN</span>
            <h2>Pindai untuk bergabung</h2>
            <canvas id="qr-canvas" width="240" height="240"></canvas>
            <p id="qr-room-code" class="qr-room-code"></p>

            <div class="qr-actions">
                <button id="qr-download" class="button button-primary button-small" type="button">
                    Unduh QR
                </button>
                <button id="qr-share" class="button button-outline button-small" type="button" hidden>
                    Bagikan
                </button>
                <button id="qr-copy" class="button button-outline button-small" type="button">
                    Salin tautan
                </button>
            </div>
        </div>
    </dialog>

    <dialog id="join-qr-dialog" class="qr-dialog" aria-labelledby="join-qr-title">
        <div class="qr-dialog-card room-qr-scan-card">
            <button
                id="close-room-qr-scanner"
                class="dialog-close"
                type="button"
                aria-label="Tutup pemindai QR"
            >
                ×
            </button>

            <span class="eyebrow">GABUNG ROOM</span>
            <h2 id="join-qr-title">Pindai kode QR</h2>
            <video id="room-qr-video" playsinline muted></video>
            <p id="room-qr-status" class="room-qr-status" aria-live="polite">
                Arahkan kamera ke QR undangan room.
            </p>
            <button id="retry-room-qr-camera" class="button button-outline button-small" type="button" hidden>
                Coba kamera lagi
            </button>
        </div>
    </dialog>

    <dialog id="username-dialog" class="qr-dialog">
        <div class="qr-dialog-card username-dialog-card">
            <button
                id="close-username"
                class="dialog-close"
                type="button"
                aria-label="Tutup"
            >
                ×
            </button>

            <span class="eyebrow">PROFIL PENGGUNA</span>
            <h2>Ubah Username</h2>

            <form id="username-form" class="username-form">
                <label for="username-input">Username baru</label>

                <input
                    id="username-input"
                    type="text"
                    minlength="3"
                    maxlength="20"
                    autocomplete="nickname"
                    placeholder="Masukkan username"
                    required
                >

                <p id="username-error" class="username-error" aria-live="polite"></p>

                <div class="username-actions">
                    <button
                        id="cancel-username"
                        class="button button-outline"
                        type="button"
                    >
                        Batal
                    </button>

                    <button class="button button-primary" type="submit">
                        Simpan
                    </button>
                </div>
            </form>
        </div>
    </dialog>

    <dialog id="call-dialog" class="call-dialog" aria-labelledby="call-peer-name">
        <div class="call-stage">
            <video id="call-remote-video" class="call-remote-video" autoplay playsinline muted hidden></video>

            <div class="call-identity">
                <span id="call-avatar" class="call-avatar" aria-hidden="true"></span>
                <h2 id="call-peer-name">Panggilan</h2>
                <p id="call-status" aria-live="polite">Menghubungkan…</p>
            </div>

            <video id="call-local-video" class="call-local-video" autoplay playsinline muted hidden></video>
        </div>

        <audio id="call-remote-audio" autoplay></audio>

        <div id="call-incoming-controls" class="call-controls" hidden>
            <span class="call-action">
                <button id="call-decline" class="call-control is-danger" type="button" aria-label="Tolak panggilan">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path transform="rotate(135 12 12)" d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z"/></svg>
                </button>
                Tolak
            </span>
            <span class="call-action">
                <button id="call-accept" class="call-control is-accept" type="button" aria-label="Terima panggilan">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z"/></svg>
                </button>
                Terima
            </span>
        </div>

        <div id="call-active-controls" class="call-controls">
            <span class="call-action">
                <button id="call-toggle-mic" class="call-control" type="button" aria-pressed="false" aria-label="Matikan mikrofon">
                    <svg class="icon-on" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 11a7 7 0 0 1-14 0"/><path d="M12 18v3"/></svg>
                    <svg class="icon-off" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z"/><path d="M19 11a7 7 0 0 1-14 0"/><path d="M12 18v3"/><path d="m3 3 18 18"/></svg>
                </button>
                <span id="call-mic-caption">Mikrofon</span>
            </span>
            <span id="call-camera-action" class="call-action">
                <button id="call-toggle-camera" class="call-control" type="button" aria-pressed="false" aria-label="Matikan kamera">
                    <svg class="icon-on" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4V8Z"/></svg>
                    <svg class="icon-off" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2"/><path d="m22 8-6 4 6 4V8Z"/><path d="m2 2 20 20"/></svg>
                </button>
                <span id="call-camera-caption">Kamera</span>
            </span>
            <span class="call-action">
                <button id="call-hangup" class="call-control is-danger" type="button" aria-label="Akhiri panggilan">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path transform="rotate(135 12 12)" d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92Z"/></svg>
                </button>
                Akhiri
            </span>
        </div>
    </dialog>

    <dialog id="send-file-dialog" class="qr-dialog send-file-dialog">
        <div class="qr-dialog-card username-dialog-card send-file-dialog-card">
            <button
                id="close-send-file"
                class="dialog-close"
                type="button"
                aria-label="Tutup"
            >
                ×
            </button>

            <span class="eyebrow">KIRIM FILE P2P</span>
            <h2>Pilih penerima</h2>

            <form id="send-file-form" class="send-file-dialog-form">
                <label class="file-picker" for="file-input">
                    <span class="file-picker-icon">↥</span>
                    <span>
                        <strong id="selected-file-name">
                            Pilih file untuk dikirim
                        </strong>
                        <small id="selected-file-size">
                            Maks. 100 MB · dikirim langsung ke penerima.
                        </small>
                    </span>
                    <span class="file-picker-browse">Ganti</span>
                </label>

                <input id="file-input" type="file" hidden>

                <div class="recipient-picker">
                    <div class="recipient-picker-head">
                        <span>Kirim kepada</span>
                        <button
                            type="button"
                            id="select-all-recipients"
                            class="button button-outline button-small"
                        >
                            Pilih Semua
                        </button>
                    </div>

                    <select
                        id="recipient-select"
                        required
                        multiple
                        size="4"
                    ></select>

                    <small id="recipient-count">
                        0 penerima dipilih
                    </small>

                    <small id="recipient-status">
                        Pilih penerima atau gunakan tombol Pilih Semua.
                    </small>
                </div>

                <div class="username-actions">
                    <button
                        id="cancel-send-file"
                        class="button button-outline"
                        type="button"
                    >
                        Batal
                    </button>
                    <button
                        id="send-file-button"
                        class="button button-primary"
                        type="submit"
                        disabled
                    >
                        Kirim file
                    </button>
                </div>
            </form>
        </div>
    </dialog>

    <dialog id="app-confirm-dialog" class="qr-dialog app-confirm-dialog" aria-labelledby="app-confirm-title" aria-describedby="app-confirm-message">
        <div class="qr-dialog-card app-confirm-card">
            <div class="app-confirm-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            </div>
            <h2 id="app-confirm-title">Permintaan Chat Pribadi</h2>
            <p id="app-confirm-message"></p>
            <div class="app-confirm-actions">
                <button id="app-confirm-reject" class="button button-outline" type="button">Tidak</button>
                <button id="app-confirm-accept" class="button button-primary" type="button">Terima</button>
            </div>
        </div>
    </dialog>

    <input id="sticker-image-input" type="file" accept="image/*" hidden>

    <div id="sticker-context-menu" class="sticker-context-menu" role="menu" hidden>
        <button id="sticker-ctx-edit" type="button" role="menuitem">Edit stiker</button>
        <button id="sticker-ctx-delete" type="button" role="menuitem" class="is-danger">Hapus</button>
    </div>

    <dialog id="sticker-editor-dialog" class="qr-dialog sticker-editor-dialog" aria-labelledby="sticker-editor-title">
        <div class="qr-dialog-card sticker-editor-card">
            <button
                id="close-sticker-editor"
                class="dialog-close"
                type="button"
                aria-label="Tutup editor stiker"
            >
                ×
            </button>

            <span class="eyebrow">STIKER</span>
            <h2 id="sticker-editor-title">Edit Stiker</h2>

            <div class="sticker-editor-stage">
                <canvas id="sticker-editor-canvas" width="512" height="512"></canvas>
            </div>

            <div class="sticker-editor-tools">
                <div class="sticker-tool-tabs" role="tablist">
                    <button id="sticker-tab-draw" class="button button-small is-active" type="button" role="tab" aria-selected="true">
                        Coret-coret
                    </button>
                    <button id="sticker-tab-text" class="button button-small" type="button" role="tab" aria-selected="false">
                        Tambahkan Teks
                    </button>
                </div>

                <div id="sticker-panel-draw" class="sticker-tool-panel">
                    <div class="sticker-color-row" id="sticker-draw-colors" aria-label="Warna kuas"></div>
                    <div class="sticker-range-row">
                        <label for="sticker-brush-size">Ukuran kuas</label>
                        <input id="sticker-brush-size" type="range" min="4" max="28" value="10">
                        <button id="sticker-undo-draw" class="button button-outline button-small" type="button">Undo</button>
                        <button id="sticker-clear-draw" class="button button-quiet button-small" type="button">Hapus</button>
                    </div>
                </div>

                <div id="sticker-panel-text" class="sticker-tool-panel" hidden>
                    <input
                        id="sticker-text-input"
                        type="text"
                        maxlength="40"
                        autocomplete="off"
                        placeholder="Ketik teks stiker (geser di gambar)..."
                    >
                    <div class="sticker-color-row" id="sticker-text-colors" aria-label="Warna teks"></div>
                    <div class="sticker-range-row">
                        <label for="sticker-text-size">Ukuran teks</label>
                        <input id="sticker-text-size" type="range" min="24" max="84" value="46">
                    </div>
                </div>
            </div>

            <div class="username-actions">
                <button id="cancel-sticker-editor" class="button button-outline" type="button">Batal</button>
                <button id="save-sticker-editor" class="button button-primary" type="button">Simpan Stiker</button>
            </div>
        </div>
    </dialog>

    <dialog id="sticker-preview-dialog" class="qr-dialog app-confirm-dialog" aria-labelledby="sticker-preview-title">
        <div class="qr-dialog-card app-confirm-card sticker-preview-card">
            <button
                id="close-sticker-preview"
                class="dialog-close"
                type="button"
                aria-label="Tutup"
            >
                ×
            </button>
            <img id="sticker-preview-img" class="sticker-preview-img" src="" alt="Pratinjau stiker">
            <h2 id="sticker-preview-title">Stiker</h2>
            <p id="sticker-preview-note">Simpan stiker ini ke daftar favorit agar bisa dipakai kapan saja.</p>
            <div class="app-confirm-actions">
                <button id="sticker-preview-close" class="button button-outline" type="button">Tutup</button>
                <button id="sticker-add-favorite" class="button button-primary" type="button">Tambahkan ke Favorit</button>
            </div>
        </div>
    </dialog>

    <div id="toast" class="toast" role="status" aria-live="polite"></div>
</body>
</html>
