document.addEventListener('DOMContentLoaded', () => {
    // const supabase = window.supabaseClient; // Removed Supabase
    const DEFAULT_API = 'https://sonicflow-music.sonicflow2025.workers.dev';
    const isLocal = window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1' ||
        window.location.port === '3000' ||
        window.location.hostname.startsWith('192.168.') ||
        window.location.hostname.startsWith('10.');

    // If local, try to use local worker if it exists, otherwise fall back to production
    // This allows seamless local development if the user runs wrangler dev
    const isProduction = window.location.hostname.includes('pages.dev') || window.location.hostname.includes('sonicflowmusic.com');
    const API_BASE = (isProduction ? DEFAULT_API : DEFAULT_API) + '/api';
    // ^ Kept simple for now as per current setup, but structured for easy local worker override if needed.

    console.log('[SonicFlow] Using API:', API_BASE);

    // Helper for XSS prevention
    function escapeHTML(str) {
        if (!str) return '';
        return str.toString()
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    // --- Toast System ---
    window.showToast = function (message, type = 'info') {
        let container = document.getElementById('toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'toast-container';
            document.body.appendChild(container);
        }

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;

        // Icon mapping
        const icons = {
            success: 'fa-circle-check',
            error: 'fa-circle-exclamation',
            info: 'fa-circle-info',
            warning: 'fa-triangle-exclamation'
        };

        toast.innerHTML = `
            <i class="fa-solid ${icons[type] || icons.info} toast-icon"></i>
            <span class="toast-message">${escapeHTML(message)}</span>
        `;

        container.appendChild(toast);

        // Trigger animation
        setTimeout(() => toast.classList.add('show'), 100);

        // Remove after delay
        setTimeout(() => {
            toast.classList.remove('show');
            setTimeout(() => {
                if (container.contains(toast)) container.removeChild(toast);
            }, 500);
        }, 4000);
    };

    // --- DOM Elements ---
    // Explicitly init Bootstrap Dropdowns to prevent intermittent failures
    const dropdownElementList = document.querySelectorAll('.dropdown-toggle');
    const dropdownList = [...dropdownElementList].map(dropdownToggleEl => new bootstrap.Dropdown(dropdownToggleEl));

    const songsContainer = document.getElementById('songs-container');
    const newHitsContainer = document.getElementById('new-hits-container');
    const trendingContainer = document.getElementById('trending-container');
    const gospelContainer = document.getElementById('gospel-container');
    const searchInput = document.getElementById('search-input');
    const audio = document.getElementById('audio-source');
    const playBtn = document.getElementById('play-btn');
    const prevBtn = document.getElementById('prev-btn');
    const nextBtn = document.getElementById('next-btn');
    const progressContainer = document.querySelector('.progress-container');
    const progressBar = document.getElementById('progress-bar');
    const progressFill = document.getElementById('progress-fill');
    const currentCover = document.getElementById('current-cover');
    const currentTitle = document.getElementById('current-title');
    const currentArtist = document.getElementById('current-artist');
    const currentTimeEl = document.getElementById('current-time');
    const durationEl = document.getElementById('total-duration');
    const volumeSlider = document.querySelector('.volume-slider');
    const navLinks = document.querySelectorAll('nav a');
    const closePlayerBtn = document.getElementById('close-player');
    const playerBar = document.querySelector('.player-bar');

    // --- State ---
    let isPlaying = false;
    let currentSongIndex = 0;
    let activePlaylist = []; // Default to empty list instead of non-existent placeholder


    // --- Initialization ---
    async function init() {
        // Mobile Fix: Reset Search & Visibility
        if (searchInput) {
            searchInput.value = '';
            const sections = [
                document.querySelector('.row.align-items-center'), // Hero
                document.querySelector('.new-hits-section'),
                document.querySelector('.for-you'),
                document.querySelector('.gospel-music'),
                document.querySelector('.featured-music')
            ];
            sections.forEach(sec => { if (sec) sec.style.display = ''; });
            const searchRes = document.getElementById('search-results-section');
            if (searchRes) searchRes.style.display = 'none';
        }
        // 0. Handle Deep Linking (Songs & Albums)
        const urlParams = new URLSearchParams(window.location.search);
        const sharedSongId = urlParams.get('songId');
        const sharedAlbumId = urlParams.get('albumId');

        async function handleDeepLink(id, type) {
            const apiPath = type === 'song' ? 'songs/single' : 'albums/single';
            const elementPrefix = type === 'song' ? 'song-' : 'album-';

            try {
                // 1. Check if already in DOM
                let targetEl = document.getElementById(`${elementPrefix}${id}`);

                if (!targetEl) {
                    // 2. Fetch details if not in DOM
                    const response = await fetch(`${API_BASE}/${apiPath}?id=${id}`);
                    if (response.ok) {
                        const item = await response.json();
                        if (item) {
                            // 3. Create Spotlight Section at the top of main if it doesn't exist
                            let spotlightSection = document.getElementById('spotlight-section');
                            if (!spotlightSection) {
                                spotlightSection = document.createElement('section');
                                spotlightSection.id = 'spotlight-section';
                                spotlightSection.className = 'container py-4';
                                spotlightSection.innerHTML = `
                                    <div class="section-header mb-4">
                                        <h2>Featured Selection</h2>
                                        <p class="text-muted">You've been shared a special pick!</p>
                                    </div>
                                    <div class="songs-grid" id="spotlight-container"></div>
                                    <hr class="mt-5 opacity-25">
                                `;
                                const main = document.querySelector('main');
                                if (main) main.prepend(spotlightSection);
                            }

                            const container = document.getElementById('spotlight-container');
                            if (type === 'song') {
                                renderSongs([item], container);
                            } else {
                                renderGenreAlbums([item], container);
                            }
                            targetEl = document.getElementById(`${elementPrefix}${id}`);
                        }
                    }
                }

                if (targetEl) {
                    // 4. Scroll & Highlight
                    setTimeout(() => {
                        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        targetEl.classList.add('spotlight-highlight');

                        // 5. Auto-play if song
                        if (type === 'song') {
                            const songJson = targetEl.getAttribute('data-song-json');
                            if (songJson) {
                                const songData = JSON.parse(songJson);
                                console.log('Auto-playing shared song:', songData.title);
                                activePlaylist = [songData];
                                loadSong(songData);
                                playSong();
                            }
                        }

                        // Remove highlight and clean URL after 5s
                        setTimeout(() => {
                            targetEl.classList.remove('spotlight-highlight');
                            // Clean URL
                            const newUrl = new URL(window.location.href);
                            newUrl.searchParams.delete('songId');
                            newUrl.searchParams.delete('albumId');
                            window.history.replaceState({}, document.title, newUrl.pathname);
                        }, 5000);
                    }, 800);
                }
            } catch (err) {
                console.warn(`Deep link failed for ${type} ${id}:`, err);
            }
        }

        if (sharedSongId) await handleDeepLink(sharedSongId, 'song');
        if (sharedAlbumId) await handleDeepLink(sharedAlbumId, 'album');

        // Active Nav
        const currentPath = window.location.pathname;
        navLinks.forEach(link => {
            if (link.getAttribute('href') && currentPath.includes(link.getAttribute('href'))) {
                navLinks.forEach(nav => nav.classList.remove('active'));
                link.classList.add('active');
            }
        });


        // 2. Fetch For You Songs (Curated)
        // 2. Fetch For You Songs (Curated)
        const forYouContainer = document.getElementById('for-you-container');
        if (forYouContainer) {
            try {
                const response = await fetch(`${API_BASE}/songs?category=for-you&limit=6`);
                if (!response.ok) throw new Error('API Error');

                const forYouSongs = await response.json();
                if (forYouSongs && forYouSongs.length > 0) {
                    console.log('Fetched For You songs');
                    renderSongs(forYouSongs, forYouContainer);
                }
            } catch (err) {
                console.log('Fetch error (For You):', err.message);
            }
        }

        // 3. Fetch All Latest Songs for Flow (New Hits & Featured)
        // 3. Fetch All Latest Songs
        try {
            const response = await fetch(`${API_BASE}/songs?limit=22`);
            if (!response.ok) throw new Error('API Error');

            const allLatestSongs = await response.json();

            if (allLatestSongs && allLatestSongs.length > 0) {
                console.log(`Fetched ${allLatestSongs.length} latest songs`);

                // New Hits (0-10)
                if (newHitsContainer) {
                    const newHits = allLatestSongs.slice(0, 10);
                    renderSongs(newHits, newHitsContainer);
                }

                // Featured Music (10-22)
                if (songsContainer) {
                    const featuredHits = allLatestSongs.slice(10, 22);
                    renderSongs(featuredHits, songsContainer);
                    activePlaylist = allLatestSongs;
                    if (gospelContainer) {
                        const gospelSongs = allLatestSongs.filter(song => song.category && song.category.includes('gospel'));
                        renderSongs(gospelSongs, gospelContainer);
                    }
                }
            }
        } catch (err) {
            console.log('Fetch error (Song Flow):', err.message);
        }

        // 3. Fetch Trending
        // 3. Fetch Trending
        if (trendingContainer) {
            try {
                const response = await fetch(`${API_BASE}/songs?order=downloads&limit=10`);
                if (!response.ok) throw new Error('API Error');

                const apiTrending = await response.json();

                if (apiTrending && apiTrending.length > 0) {
                    console.log('Fetched trending');
                    renderTrending(apiTrending);
                }
            } catch (err) {
                console.log('Fetch error (Trending):', err.message);
            }
        }

        // 4. Load Dynamic Carousel
        try {
            await loadCarousel();
        } catch (e) {
            console.warn("Carousel failed to load:", e);
        }

        // 5. Load Genre Pages
        // 5. Load Genre Pages (Songs & Albums)
        const genrePages = [
            { id: 'genre-container-gospel', albumId: 'albums-container-gospel', category: 'gospel' },
            { id: 'genre-container-hiphop', albumId: 'albums-container-hiphop', category: 'hiphop' },
            { id: 'genre-container-rnb', albumId: 'albums-container-rnb', category: 'rnb' },
            { id: 'genre-container-afrobeats', albumId: 'albums-container-afrobeats', category: 'afrobeats' }
        ];

        for (const genre of genrePages) {
            // A. Load Songs
            // A. Load Songs
            const container = document.getElementById(genre.id);
            if (container) {
                try {
                    // Use the generic search/filter endpoint
                    const response = await fetch(`${API_BASE}/songs?category=${genre.category}`);
                    if (!response.ok) throw new Error('API Error');

                    const genreSongs = await response.json();

                    if (genreSongs && genreSongs.length > 0) {
                        console.log(`Loaded ${genre.category} songs`);
                        renderSongs(genreSongs, container);
                        activePlaylist = genreSongs;
                    } else {
                        container.innerHTML = '<div class="text-center text-muted py-5"><i class="fa-solid fa-music fa-2x mb-3"></i><p>No songs found in this category yet.</p></div>';
                    }
                } catch (err) {
                    console.error(`Error loading ${genre.category} songs:`, err);
                }
            }

            // B. Load Albums (Inferred from Songs)
            const albumContainer = document.getElementById(genre.albumId);
            if (albumContainer) {
                try {
                    // 1. Fetch recent songs to find albums (re-using the query above would be efficient but let's stick to flow)
                    // We'll just fetch a batch of songs for this genre to find albums
                    const response = await fetch(`${API_BASE}/songs?category=${genre.category}&limit=50`);
                    if (!response.ok) throw new Error('API Error');
                    const songData = await response.json();

                    if (songData && songData.length > 0) {
                        // 2. Extract unique album names
                        const albumNames = [...new Set(songData.map(s => s.album_name).filter(n => n))];

                        if (albumNames.length > 0) {
                            // 3. Fetch Albums details
                            const albResponse = await fetch(`${API_BASE}/albums`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ albumNames })
                            });

                            const genreAlbums = await albResponse.json();

                            if (genreAlbums && genreAlbums.length > 0) {
                                renderGenreAlbums(genreAlbums, albumContainer);
                            } else {
                                albumContainer.innerHTML = '<div class="text-center text-muted py-5"><i class="fa-solid fa-compact-disc fa-2x mb-3"></i><p>No albums found for this genre.</p></div>';
                            }
                        } else {
                            albumContainer.innerHTML = '<div class="text-center text-muted py-5"><i class="fa-solid fa-compact-disc fa-2x mb-3"></i><p>No albums found.</p></div>';
                        }
                    } else {
                        albumContainer.innerHTML = '<div class="text-center text-muted py-5"><i class="fa-solid fa-compact-disc fa-2x mb-3"></i><p>No albums found.</p></div>';
                    }

                } catch (err) {
                    console.error(`Error loading ${genre.category} albums:`, err);
                }
            }
        }

        // End Init
    }

    async function downloadAlbumAsZip(album, btn) {
        const originalContent = btn.innerHTML;
        try {
            if (typeof JSZip === 'undefined') {
                throw new Error('JSZip library not loaded. Please refresh.');
            }

            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Downloading...';

            // Fetch tracks via Worker API
            const res = await fetch(`${API_BASE}/songs?album=${encodeURIComponent(album.album_name)}`);
            if (!res.ok) throw new Error('Failed to fetch album tracks');
            const tracks = await res.json();

            if (!tracks || tracks.length === 0) {
                if (window.showToast) window.showToast('No tracks found for this album.', 'warning');
                btn.disabled = false;
                btn.innerHTML = originalContent;
                return;
            }

            const zip = new JSZip();
            const folderName = `${album.album_name} - ${album.artist_name || album.artist || 'Artist'}`;
            const folder = zip.folder(folderName);

            for (let i = 0; i < tracks.length; i++) {
                const track = tracks[i];
                btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Track ${i + 1}/${tracks.length}...`;

                try {
                    const trackRes = await fetch(`${API_BASE}/download?id=${track.id}`);
                    if (!trackRes.ok) throw new Error(`Failed to download ${track.title}`);
                    let blob = await trackRes.blob();

                    // Tag with cover art
                    blob = await tagAudioWithCover(blob, {
                        ...track,
                        cover_url: album.cover_image_url || track.cover_url
                    });

                    const fileName = `${track.title} - ${track.artist}.mp3`;
                    folder.file(fileName, blob);
                } catch (songErr) {
                    console.warn(`Skipping ${track.title}:`, songErr);
                }
            }

            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Zipping...';
            const content = await zip.generateAsync({ type: "blob" });

            const zipFileName = `${folderName}.zip`;
            const link = document.createElement('a');
            link.href = URL.createObjectURL(content);
            link.download = zipFileName;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);

            if (window.showToast) window.showToast("Album ZIP downloaded!", "success");
            btn.disabled = false;
            btn.innerHTML = originalContent;

        } catch (err) {
            console.error('Download error:', err);
            if (window.showToast) window.showToast('Error: ' + err.message, 'error');
            btn.disabled = false;
            btn.innerHTML = originalContent;
        }
    }

    async function tagAudioWithCover(audioBlob, song) {
        if (typeof ID3Writer === 'undefined') {
            console.warn('ID3Writer not loaded, skipping tagging');
            return audioBlob;
        }

        try {
            const arrayBuffer = await audioBlob.arrayBuffer();
            const writer = new ID3Writer(arrayBuffer);

            // Basic tags
            writer.setFrame('TIT2', song.title || 'Unknown Title')
                .setFrame('TPE1', [song.artist || 'Unknown Artist'])
                .setFrame('TALB', song.album_name || '');

            // Add cover art if it exists
            if (song.cover_url || song.cover_image_url) {
                try {
                    const coverUrl = song.cover_url || song.cover_image_url;
                    // Use proxy to avoid CORS issues
                    const imgRes = await fetch(`${API_BASE}/proxy-cover?url=${encodeURIComponent(coverUrl)}`);
                    if (imgRes.ok) {
                        const imgBlob = await imgRes.blob();
                        const imgBuffer = await imgBlob.arrayBuffer();
                        writer.setFrame('APIC', {
                            type: 3,
                            data: imgBuffer,
                            description: 'Cover'
                        });
                    }
                } catch (e) {
                    console.warn('Failed to fetch cover art for tagging:', e);
                }
            }

            writer.addTag();
            return writer.getBlob();
        } catch (err) {
            console.error('Tagging failed:', err);
            return audioBlob; // Return original if tagging fails
        }
    }

    // --- Rendering ---
    function renderGenreAlbums(albums, container) {
        container.innerHTML = '';
        albums.forEach(album => {
            const wrapper = document.createElement('div');
            wrapper.classList.add('song-wrapper');
            wrapper.id = `album-${album.id}`;
            // Re-use song card style but with Album details
            wrapper.innerHTML = `
                <div class="song-card">
                    <div class="album-art">
                        <img src="${album.cover_image_url}" alt="${escapeHTML(album.album_name)}" loading="lazy" width="200" height="200">
                    </div>
                </div>
                <div class="song-info-external">
                    <h3>${escapeHTML(album.album_name)}</h3>
                    <p>${escapeHTML(album.artist_name)}</p>
                </div>
                 <div class="song-actions-external" style="display: flex; gap: 0.5rem;">
                    <a href="album.html?albumId=${album.id}" class="btn-primary" style="padding: 0.5rem 1rem; font-size: 0.8rem; border-radius: 20px; text-decoration:none; flex: 1; text-align: center;">
                        View
                    </a>
                    <button class="btn-primary download-album-btn" style="padding: 0.5rem 1rem; font-size: 0.8rem; border-radius: 20px; flex: 1;">
                        <i class="fa-solid fa-download"></i> ZIP
                    </button>
                </div>
            `;

            const zipBtn = wrapper.querySelector('.download-album-btn');
            zipBtn.addEventListener('click', () => {
                downloadAlbumAsZip(album, zipBtn);
            });

            container.appendChild(wrapper);
        });
    }

    // --- Rendering ---
    function renderSongs(songsToRender, container = songsContainer) {
        if (!container) return;
        container.innerHTML = '';
        songsToRender.forEach((song, index) => {
            const wrapper = document.createElement('div');
            wrapper.classList.add('song-wrapper');
            wrapper.id = `song-${song.id}`;
            wrapper.setAttribute('data-song-json', JSON.stringify(song));

            const card = document.createElement('div');
            card.classList.add('song-card');
            card.innerHTML = `
                <div class="album-art">
                    <img src="${song.cover_url}" alt="${escapeHTML(song.title)}" loading="lazy" width="200" height="200">
                </div>
            `;
            card.addEventListener('click', () => {
                activePlaylist = songsToRender;
                currentSongIndex = index;
                loadSong(song);
                playSong();
            });

            const info = document.createElement('div');
            info.classList.add('song-info-external');
            info.innerHTML = `
                <h3>${escapeHTML(song.title)}</h3>
                <p>${escapeHTML(song.artist)}</p>
                <div class="play-count-badge">
                    <i class="fa-solid fa-play"></i> ${(song.plays || 0).toLocaleString()}
                </div>
            `;

            const actions = document.createElement('div');
            actions.classList.add('song-actions-external');
            actions.innerHTML = `
                <button class="like-btn" type="button" aria-label="Like ${escapeHTML(song.title)}">
                   <i class="fa-regular fa-heart"></i> <span class="like-count" style="margin-left: 5px; font-size: 0.8rem;">0</span>
                </button>
                <button class="share-btn">
                   <i class="fa-solid fa-share-nodes"></i>
                </button>
                <button class="download-btn" type="button" aria-label="Download ${escapeHTML(song.title)}">
                   <i class="fa-solid fa-download"></i> <span class="download-count" style="margin-left: 5px; font-size: 0.8rem;">${song.downloads || 0}</span>
                </button>
            `;

            const likeBtn = actions.querySelector('.like-btn');
            if (likeBtn) {
                // Initialize state from local storage
                const likedSongs = JSON.parse(localStorage.getItem('likedSongs')) || [];
                const isLiked = likedSongs.includes(song.id.toString());

                if (isLiked) {
                    likeBtn.classList.add('active');
                    likeBtn.querySelector('i').classList.remove('fa-regular');
                    likeBtn.querySelector('i').classList.add('fa-solid');
                }

                const countSpan = likeBtn.querySelector('.like-count');
                let currentLikes = song.likes || 0;
                countSpan.innerText = currentLikes;

                likeBtn.addEventListener('click', async (e) => {
                    e.stopPropagation();

                    const icon = likeBtn.querySelector('i');
                    const isNowActive = !likeBtn.classList.contains('active');

                    // Optimistic UI Update
                    likeBtn.classList.toggle('active');

                    if (isNowActive) {
                        icon.classList.remove('fa-regular');
                        icon.classList.add('fa-solid');
                        currentLikes++;
                    } else {
                        icon.classList.remove('fa-solid');
                        icon.classList.add('fa-regular');
                        currentLikes = Math.max(0, currentLikes - 1);
                    }
                    countSpan.innerText = currentLikes;

                    // Update Local Storage
                    const storedLikes = JSON.parse(localStorage.getItem('likedSongs')) || [];
                    if (isNowActive) {
                        if (!storedLikes.includes(song.id.toString())) {
                            storedLikes.push(song.id.toString());
                        }
                    } else {
                        const index = storedLikes.indexOf(song.id.toString());
                        if (index > -1) {
                            storedLikes.splice(index, 1);
                        }
                    }
                    localStorage.setItem('likedSongs', JSON.stringify(storedLikes));

                    // Update Backend (Secure RPC)
                    // Update Backend (Secure RPC)
                    try {
                        const action = isNowActive ? 'increment' : 'decrement';
                        const res = await fetch(`${API_BASE}/rpc/like`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ row_id: song.id, action })
                        });
                        if (!res.ok) throw new Error(`Server error: ${res.status}`);
                    } catch (err) {
                        console.error('Like sync error:', err);
                        // Revert UI on failure
                        likeBtn.classList.toggle('active');
                        if (isNowActive) {
                            icon.classList.add('fa-regular');
                            icon.classList.remove('fa-solid');
                            currentLikes = Math.max(0, currentLikes - 1);
                        } else {
                            icon.classList.add('fa-solid');
                            icon.classList.remove('fa-regular');
                            currentLikes++;
                        }
                        countSpan.innerText = currentLikes;
                    }
                });
            }
            const shareBtn = actions.querySelector('.share-btn');
            if (shareBtn) {
                shareBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    shareSong(song);
                });
            }

            const downloadBtn = actions.querySelector('.download-btn');
            if (downloadBtn) {
                downloadBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    console.log('Download clicked for:', song.title);
                    const countSpan = downloadBtn.querySelector('.download-count');
                    if (countSpan) {
                        let current = parseInt(countSpan.innerText) || 0;
                        countSpan.innerText = current + 1;
                    }
                    downloadSong(song, downloadBtn);
                });
            }

            // Play on card click
            card.addEventListener('click', () => {
                console.log('Card clicked for:', song.title);
                activePlaylist = songsToRender;
                currentSongIndex = index;
                loadSong(song);
                playSong();
            });

            wrapper.appendChild(card);
            wrapper.appendChild(info);
            wrapper.appendChild(actions);
            container.appendChild(wrapper);
        });
    }

    function renderTrending(songsToRender) {
        if (!trendingContainer) return;

        trendingContainer.innerHTML = '';
        songsToRender.forEach((song, index) => {
            const item = document.createElement('div');
            item.classList.add('trending-item');
            item.id = `song-${song.id}`;
            item.setAttribute('data-song-json', JSON.stringify(song));
            item.innerHTML = `
                <div class="rank-number">#${index + 1}</div>
                <div class="album-art" style="width: 60px; height: 60px; margin-right: 1.5rem; margin-bottom: 0;">
                    <img src="${song.cover_url || 'https://via.placeholder.com/60'}" alt="${escapeHTML(song.title)}" loading="lazy" width="60" height="60">
                </div>
                <div class="trending-info">
                    <h4>${escapeHTML(song.title)}</h4>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <p style="color: var(--text-muted); font-size: 0.9rem; margin-bottom: 0;">${escapeHTML(song.artist)}</p>
                        <span class="play-count-badge">
                            <i class="fa-solid fa-play"></i> ${(song.plays || 0).toLocaleString()}
                        </span>
                    </div>
                </div>
                <div class="trending-actions" style="display: flex; gap: 0.5rem; align-items: center;">
                    <button class="share-btn-trending" title="Share">
                        <i class="fa-solid fa-share-nodes"></i>
                    </button>
                    <button class="btn-primary play-btn-trending" style="padding: 0.5rem 1.5rem; font-size: 0.9rem;" title="Play">
                        <i class="fa-solid fa-play"></i>
                    </button>
                    <button class="download-btn-trending" style="background: transparent; border: 1px solid #2575fc; color: #2575fc; width: auto; padding: 0 12px; height: 40px; border-radius: 20px; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.3s ease;" title="Download">
                        <i class="fa-solid fa-download"></i> <span class="download-count" style="margin-left: 5px; font-size: 0.9rem;">${song.downloads || 0}</span>
                    </button>
                </div>
            `;

            const shareBtn = item.querySelector('.share-btn-trending');
            if (shareBtn) {
                shareBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    shareSong(song);
                });
            }

            const playBtnItem = item.querySelector('.play-btn-trending');
            if (playBtnItem) {
                playBtnItem.addEventListener('click', (e) => {
                    e.stopPropagation();
                    console.log('Trending Play Clicked:', song.title);
                    activePlaylist = songsToRender;
                    currentSongIndex = index;
                    loadSong(song);
                    playSong();
                });
            }

            const downloadBtn = item.querySelector('.download-btn-trending');
            if (downloadBtn) {
                downloadBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    console.log('Trending Download Clicked:', song.title);
                    const countSpan = downloadBtn.querySelector('.download-count');
                    if (countSpan) {
                        let current = parseInt(countSpan.innerText) || 0;
                        countSpan.innerText = current + 1;
                    }
                    downloadSong(song, downloadBtn);
                });
            }

            item.addEventListener('click', (e) => {
                if (!e.target.closest('button')) {
                    console.log('Trending Item Clicked (Row):', song.title);
                    activePlaylist = songsToRender;
                    currentSongIndex = index;
                    loadSong(song);
                    playSong();
                }
            });

            trendingContainer.appendChild(item);
        });
    }

    function renderSearchAlbums(albums, container) {
        albums.forEach(album => {
            const wrapper = document.createElement('div');
            wrapper.classList.add('song-wrapper');
            wrapper.id = `album-${album.id}`;

            wrapper.innerHTML = `
                <div class="song-card">
                    <div class="album-art">
                        <img src="${album.cover_image_url}" alt="${escapeHTML(album.album_name)}">
                    </div>
                </div>
                <div class="song-info-external">
                    <h3>${escapeHTML(album.album_name)}</h3>
                    <p>${escapeHTML(album.artist_name)}</p>
                </div>
                <div class="song-actions-external" style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
                    <button class="share-btn share-album-btn" title="Share Album">
                        <i class="fa-solid fa-share-nodes"></i>
                    </button>
                    <button class="btn-primary download-album" style="padding: 0.5rem 1rem; font-size: 0.8rem; border-radius: 20px; flex: 1;">
                        <i class="fa-solid fa-download"></i> ZIP
                    </button>
                    <button class="view-album-tracks" style="padding: 0.5rem 1rem; font-size: 0.8rem; border-radius: 20px; background: rgba(255,255,255,0.1); color: #fff; width: 100%; margin-top: 5px;">
                        <i class="fa-solid fa-list"></i> View Tracks
                    </button>
                </div>
            `;

            // Add event listeners for share and download
            const shareBtn = wrapper.querySelector('.share-album-btn');
            shareBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const shareUrl = `${window.location.origin}/album.html?albumId=${album.id}`;
                try {
                    await navigator.clipboard.writeText(shareUrl);
                    showToast(`Album link copied to clipboard!`, 'success');
                } catch (err) {
                    console.error('Failed to copy link:', err);
                    showToast('Link: ' + shareUrl, 'info');
                }
            });

            const downloadBtn = wrapper.querySelector('.download-album');
            downloadBtn.addEventListener('click', () => {
                downloadAlbumAsZip(album, downloadBtn);
            });

            const viewBtn = wrapper.querySelector('.view-album-tracks');
            viewBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                showAlbumTracks(album);
            });

            wrapper.querySelector('.song-card').addEventListener('click', () => {
                window.location.href = `album.html?albumId=${album.id}`;
            });

            container.appendChild(wrapper);
        });
    }

    async function showAlbumTracks(album) {
        // Create modal if not exists
        let modal = document.getElementById('album-tracks-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'album-tracks-modal';
            modal.className = 'tracks-modal';
            document.body.appendChild(modal);
        }

        modal.innerHTML = `
            <div class="modal-content">
                <span class="close-modal">&times;</span>
                <div class="modal-header-album">
                    <img src="${album.cover_image_url || 'https://via.placeholder.com/150'}" alt="${escapeHTML(album.album_name)}">
                    <div class="modal-album-info">
                        <h2>${escapeHTML(album.album_name)}</h2>
                        <p>${escapeHTML(album.artist_name)}</p>
                    </div>
                </div>
                <div class="track-list" id="modal-track-list">
                    <div class="text-center py-4"><i class="fa-solid fa-spinner fa-spin"></i> Loading tracks...</div>
                </div>
            </div>
        `;

        modal.classList.add('active');

        modal.querySelector('.close-modal').onclick = () => {
            modal.classList.remove('active');
        };

        // Close on outside click
        modal.onclick = (e) => {
            if (e.target === modal) modal.classList.remove('active');
        };

        try {
            const response = await fetch(`${API_BASE}/songs?album=${encodeURIComponent(album.album_name)}`);
            if (!response.ok) throw new Error('API Error');
            const tracks = await response.json();

            const listContainer = document.getElementById('modal-track-list');
            if (!tracks || tracks.length === 0) {
                listContainer.innerHTML = '<p class="text-muted text-center py-4">No tracks found for this album.</p>';
            } else {
                listContainer.innerHTML = '';
                tracks.forEach((track, index) => {
                    const item = document.createElement('div');
                    item.className = 'track-list-item';
                    item.innerHTML = `
                    <div class="track-left" style="display: flex; align-items: center; gap: 15px; flex: 1; cursor: pointer;">
                        <span class="track-number">${index + 1}</span>
                        <div style="display: flex; flex-direction: column;">
                            <span class="track-name">${escapeHTML(track.title)}</span>
                            <span class="track-plays" style="font-size: 0.75rem; color: var(--text-muted); opacity: 0.8;">
                                <i class="fa-solid fa-play" style="font-size: 0.7rem;"></i> ${(track.plays || 0).toLocaleString()}
                            </span>
                        </div>
                    </div>
                        <div class="track-actions" style="display: flex; align-items: center; gap: 15px;">
                            <button class="track-download-btn" title="Download ${escapeHTML(track.title)}">
                                <i class="fa-solid fa-download"></i>
                            </button>
                            <i class="fa-solid fa-play play-track-icon"></i>
                        </div>
                    `;

                    const trackLeft = item.querySelector('.track-left');
                    const playIcon = item.querySelector('.play-track-icon');
                    const downloadBtn = item.querySelector('.track-download-btn');

                    const handlePlay = () => {
                        window.setPlaylist(tracks);
                        window.loadSong(track);
                        window.playSong();
                    };

                    trackLeft.addEventListener('click', handlePlay);
                    playIcon.addEventListener('click', handlePlay);

                    downloadBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        downloadSong(track, downloadBtn);
                    });

                    listContainer.appendChild(item);
                });
            }
        } catch (err) {
            console.error('Error fetching tracks:', err);
            document.getElementById('modal-track-list').innerHTML = '<p class="text-danger text-center py-4">Error loading tracks.</p>';
        }
    }

    function renderSearchSongs(songsToRender, container) {
        songsToRender.forEach((song, index) => {
            const wrapper = document.createElement('div');
            wrapper.classList.add('song-wrapper');
            wrapper.id = `song-${song.id}`;
            wrapper.setAttribute('data-song-json', JSON.stringify(song));

            const card = document.createElement('div');
            card.classList.add('song-card');
            card.innerHTML = `
                <div class="album-art">
                    <img src="${song.cover_url}" alt="${escapeHTML(song.title)}" loading="lazy" width="200" height="200">
                </div>
            `;
            card.addEventListener('click', () => {
                activePlaylist = songsToRender;
                currentSongIndex = index;
                loadSong(song);
                playSong();
            });

            const info = document.createElement('div');
            info.classList.add('song-info-external');
            info.innerHTML = `
                <h3>${escapeHTML(song.title)}</h3>
                <p>${escapeHTML(song.artist)}</p>
                <div class="play-count-badge">
                    <i class="fa-solid fa-play"></i> ${(song.plays || 0).toLocaleString()}
                </div>
            `;

            const actions = document.createElement('div');
            actions.classList.add('song-actions-external');
            actions.innerHTML = `
                <button class="like-btn" type="button" aria-label="Like ${escapeHTML(song.title)}">
                   <i class="fa-regular fa-heart"></i> <span class="like-count" style="margin-left: 5px; font-size: 0.8rem;">0</span>
                </button>
                <button class="share-btn">
                   <i class="fa-solid fa-share-nodes"></i>
                </button>
                <button class="download-btn" type="button" aria-label="Download ${escapeHTML(song.title)}">
                   <i class="fa-solid fa-download"></i> <span class="download-count" style="margin-left: 5px; font-size: 0.8rem;">${song.downloads || 0}</span>
                </button>
            `;

            const likeBtn = actions.querySelector('.like-btn');
            if (likeBtn) {
                const likedSongs = JSON.parse(localStorage.getItem('likedSongs')) || [];
                const isLiked = likedSongs.includes(song.id.toString());

                if (isLiked) {
                    likeBtn.classList.add('active');
                    likeBtn.querySelector('i').classList.remove('fa-regular');
                    likeBtn.querySelector('i').classList.add('fa-solid');
                }

                const countSpan = likeBtn.querySelector('.like-count');
                let currentLikes = song.likes || 0;
                countSpan.innerText = currentLikes;

                likeBtn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const icon = likeBtn.querySelector('i');
                    const isNowActive = !likeBtn.classList.contains('active');
                    likeBtn.classList.toggle('active');

                    if (isNowActive) {
                        icon.classList.remove('fa-regular');
                        icon.classList.add('fa-solid');
                        currentLikes++;
                    } else {
                        icon.classList.remove('fa-solid');
                        icon.classList.add('fa-regular');
                        currentLikes = Math.max(0, currentLikes - 1);
                    }
                    countSpan.innerText = currentLikes;

                    const storedLikes = JSON.parse(localStorage.getItem('likedSongs')) || [];
                    if (isNowActive) {
                        if (!storedLikes.includes(song.id.toString())) storedLikes.push(song.id.toString());
                    } else {
                        const index = storedLikes.indexOf(song.id.toString());
                        if (index > -1) storedLikes.splice(index, 1);
                    }
                    localStorage.setItem('likedSongs', JSON.stringify(storedLikes));

                    try {
                        const action = isNowActive ? 'increment' : 'decrement';
                        await fetch(`${API_BASE}/rpc/like`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ row_id: song.id, action })
                        });
                    } catch (err) { console.error('Like sync error:', err); }
                });
            }

            const shareBtn = actions.querySelector('.share-btn');
            if (shareBtn) {
                shareBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    shareSong(song);
                });
            }

            const downloadBtn = actions.querySelector('.download-btn');
            if (downloadBtn) {
                downloadBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const countSpan = downloadBtn.querySelector('.download-count');
                    if (countSpan) {
                        let current = parseInt(countSpan.innerText) || 0;
                        countSpan.innerText = current + 1;
                    }
                    downloadSong(song, downloadBtn);
                });
            }

            wrapper.appendChild(card);
            wrapper.appendChild(info);
            wrapper.appendChild(actions);
            container.appendChild(wrapper);
        });
    }

    async function loadCarousel() {
        const carouselInner = document.querySelector('.carousel-inner');
        if (!carouselInner) return;

        try {
            const response = await fetch(`${API_BASE}/carousel`);
            const slides = await response.json();

            if (slides && slides.length > 0) {
                carouselInner.innerHTML = '';
                slides.forEach((slide, index) => {
                    const item = document.createElement('div');
                    item.classList.add('carousel-item');
                    if (index === 0) item.classList.add('active');

                    const fetchPriority = index === 0 ? 'fetchpriority="high"' : 'loading="lazy"';
                    item.innerHTML = `
                        <img src="${slide.image_url}" class="d-block w-100" alt="${slide.title}" style="object-fit: cover; height: 100%;" ${fetchPriority}> 
                        <div class="carousel-caption d-block">
                            <h5>${slide.title}</h5>
                            <p>${slide.subtitle || ''}</p>
                        </div>
                    `;
                    carouselInner.appendChild(item);
                });
            }
        } catch (err) {
            console.error('Error loading carousel:', err);
        }
    }

    async function downloadSong(song, btnRef = null) {
        try {
            fetch(`${API_BASE}/rpc/increment_downloads`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ row_id: song.id })
            }).catch(e => console.warn('RPC call failed:', e));
        } catch (err) { console.warn('Backend interaction failed:', err); }

        try {
            let downloadBtn = btnRef;
            if (!downloadBtn && song.title) {
                try {
                    const escapedTitle = CSS.escape(`Download ${song.title}`);
                    downloadBtn = document.querySelector(`button[aria-label="${escapedTitle}"]`) ||
                        document.querySelector('.download-btn-trending');
                } catch (e) { }
            }

            let originalIcon = '';
            if (downloadBtn) {
                originalIcon = downloadBtn.innerHTML;
                downloadBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
            }

            const downloadUrl = `${API_BASE}/download?id=${song.id}`;
            const res = await fetch(downloadUrl);
            if (!res.ok) throw new Error('Download request failed');

            let blob = await res.blob();

            // Tag with cover art
            if (window.showToast) window.showToast('Embedding cover art...', 'info');
            blob = await tagAudioWithCover(blob, song);

            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.style.display = 'none';
            a.href = url;
            a.download = `${song.title} - ${song.artist}.mp3`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);

            if (downloadBtn) downloadBtn.innerHTML = originalIcon;

        } catch (err) {
            console.error('Download trigger failed:', err);
            if (btnRef) btnRef.innerHTML = '<i class="fa-solid fa-download"></i>';
            showToast('Download failed to start. Please try again.', 'error');
        }
    }

    async function shareSong(song) {
        const shareUrl = `${window.location.origin}${window.location.pathname}?songId=${song.id}`;
        try {
            await navigator.clipboard.writeText(shareUrl);
            showToast(`Link copied to clipboard!`, 'success');
        } catch (err) {
            console.error('Failed to copy link:', err);
            showToast('Link: ' + shareUrl, 'info');
        }
    }

    function loadSong(song) {
        if (!audio) return;

        if (playerBar) playerBar.classList.remove('hidden-player');

        if (currentTitle) currentTitle.innerText = song.title || 'Unknown Title';
        if (currentArtist) currentArtist.innerText = song.artist || 'Unknown Artist';
        if (currentCover) currentCover.src = song.cover_url || 'https://via.placeholder.com/60';

        if (song.audio_url) {
            if (audio.src.startsWith('blob:')) window.URL.revokeObjectURL(audio.src);
            audio.src = song.audio_url;

            const errorHandler = async (e) => {
                audio.removeEventListener('error', errorHandler);
                try {
                    const response = await fetch(song.audio_url);
                    if (!response.ok) throw new Error(`Fetch failed: ${response.status}`);
                    const blob = await response.blob();
                    const audioBlob = new Blob([blob], { type: 'audio/mpeg' });
                    const blobUrl = window.URL.createObjectURL(audioBlob);
                    audio.src = blobUrl;
                    audio.load();
                    audio.play().catch(err => {
                        console.error("Blob playback failed:", err);
                        showToast("Playback Error: " + err.message, 'error');
                    });
                } catch (fetchErr) {
                    console.error('Blob fallback failed:', fetchErr);
                    showToast('Final Playback Error. Please check your connection.', 'error');
                }
            };

            audio.addEventListener('error', errorHandler, { once: true });
            audio.load();
        }

        if (progressFill) progressFill.style.width = '0%';
        if (currentTimeEl) currentTimeEl.innerText = '0:00';
        song.hasBeenCounted = false;
    }

    function playSong() {
        if (!audio || !audio.src || audio.src === window.location.href) return;
        const playPromise = audio.play();
        if (playPromise !== undefined) {
            playPromise.then(() => {
                isPlaying = true;
                if (playBtn) playBtn.innerHTML = '<i class="fa-solid fa-pause"></i>';
                const currentSong = activePlaylist[currentSongIndex];
                if (currentSong && !currentSong.hasBeenCounted) {
                    currentSong.hasBeenCounted = true;
                    fetch(`${API_BASE}/rpc/increment_plays`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ row_id: currentSong.id })
                    }).catch(err => console.warn('Play count RPC failed:', err));
                }
            }).catch(error => {
                console.error("Playback failed:", error);
                isPlaying = false;
                if (playBtn) playBtn.innerHTML = '<i class="fa-solid fa-play"></i>';
            });
        }
    }

    function pauseSong() {
        if (!audio) return;
        isPlaying = false;
        if (playBtn) playBtn.innerHTML = '<i class="fa-solid fa-play"></i>';
        audio.pause();
    }

    window.loadSong = loadSong;
    window.playSong = playSong;
    window.pauseSong = pauseSong;
    window.downloadSong = downloadSong;
    window.showAlbumTracks = showAlbumTracks;
    window.downloadAlbumAsZip = downloadAlbumAsZip;
    window.setPlaylist = (playlist) => { activePlaylist = playlist; };

    // --- Search Logic ---
    if (searchInput) {
        let debounceTimer;
        const currentPage = window.location.pathname.split('/').pop() || 'index.html';

        const heroSection = document.querySelector('.row.align-items-center');
        const newHitsSection = document.querySelector('.new-hits-section');
        const forYouSection = document.querySelector('.for-you');
        const gospelSection = document.querySelector('.gospel-music');
        const featuredSection = document.querySelector('.featured-music');
        const featuredHeader = featuredSection?.querySelector('.section-header h2');
        const albumHero = document.getElementById('album-hero');
        const albumTitle = document.getElementById('albums-title');
        const trendingMainSection = trendingContainer?.closest('.container');
        const genreMainContent = document.querySelectorAll('main > .container, .latest-albums, main > section');
        const isGenrePage = ['gospel', 'hiphop', 'rnb', 'afrobeats'].some(page => currentPage.includes(page));

        let resultsContainer;
        let searchResultsSection;

        // Ensure we have a search results section if not on index/trending/album pages
        const mainElement = document.querySelector('main');
        let searchSectionId = 'search-results-section';

        if (currentPage.includes('trending')) {
            resultsContainer = trendingContainer;
        } else if (currentPage.includes('album.html') && !currentPage.includes('albumId=')) {
            // Only use albums-container if we are on the main albums page, not a single album view
            resultsContainer = document.getElementById('albums-container');
        } else {
            // Create or get dynamic search results section
            if (mainElement && !document.getElementById(searchSectionId)) {
                searchResultsSection = document.createElement('section');
                searchResultsSection.id = searchSectionId;
                searchResultsSection.className = 'container py-5';
                searchResultsSection.style.display = 'none';
                searchResultsSection.style.marginTop = '80px';
                searchResultsSection.innerHTML = `
                    <h2 id="search-results-title" class="mb-4"></h2>
                    <div id="search-results-container" class="songs-grid"></div>
                `;
                mainElement.prepend(searchResultsSection);
            }
            resultsContainer = document.getElementById('search-results-container');
            searchResultsSection = document.getElementById(searchSectionId);
        }

        searchInput.addEventListener('input', (e) => {
            const searchTerm = e.target.value.trim();
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(async () => {
                if (searchTerm.length === 0) {
                    // Reset visibility
                    if (heroSection) heroSection.style.display = '';
                    if (newHitsSection) newHitsSection.style.display = '';
                    if (forYouSection) forYouSection.style.display = '';
                    if (gospelSection) gospelSection.style.display = '';
                    if (featuredSection) featuredSection.style.display = '';
                    if (albumHero) {
                        const heroContent = albumHero.querySelector('.hero-content');
                        if (heroContent) heroContent.style.display = '';
                    }
                    if (albumTitle) albumTitle.style.display = '';
                    if (trendingMainSection) trendingMainSection.style.display = '';
                    if (searchResultsSection) searchResultsSection.style.display = 'none';
                    if (isGenrePage) genreMainContent.forEach(section => section.style.display = '');
                    if (currentPage.includes('pro')) {
                        const proContent = document.querySelector('main > .container');
                        if (proContent) proContent.style.display = '';
                    }
                    if (featuredHeader) featuredHeader.innerText = 'Featured Tracks';

                    // Re-initialize content
                    if (currentPage.includes('album.html')) {
                        if (window.initAlbums) window.initAlbums(); else init();
                    } else {
                        init();
                    }
                    return;
                }

                try {
                    // Hide main content sections
                    if (currentPage.includes('trending')) {
                        // For trending, we reuse the existing container, but might want to hide header text
                        const trendingTitle = document.querySelector('main h2');
                        if (trendingTitle) trendingTitle.innerText = `Search results for "${searchTerm}"`;
                    } else if (currentPage.includes('album.html')) {
                        // Fix: Don't hide the entire albumHero as it contains the albums-container
                        const heroContent = albumHero?.querySelector('.hero-content');
                        if (heroContent) heroContent.style.display = 'none';
                        if (albumTitle) albumTitle.style.display = 'none';
                    } else if (currentPage.includes('index.html') || currentPage === '') {
                        if (heroSection) heroSection.style.display = 'none';
                        if (newHitsSection) newHitsSection.style.display = 'none';
                        if (forYouSection) forYouSection.style.display = 'none';
                        if (gospelSection) gospelSection.style.display = 'none';
                        if (featuredSection) featuredSection.style.display = 'none';
                        if (searchResultsSection) {
                            searchResultsSection.style.display = 'block';
                            const title = document.getElementById('search-results-title');
                            if (title) title.innerText = `Search results for "${searchTerm}"`;
                        }
                    } else {
                        // Default fallback for Genre and Pro pages
                        if (isGenrePage) {
                            genreMainContent.forEach(section => section.style.display = 'none');
                        }
                        if (currentPage.includes('pro')) {
                            const proContent = document.querySelector('main > .container');
                            if (proContent) proContent.style.display = 'none';
                        }

                        if (searchResultsSection) {
                            searchResultsSection.style.display = 'block';
                            const title = document.getElementById('search-results-title');
                            if (title) title.innerText = `Search results for "${searchTerm}"`;
                        }
                    }

                    let songResults = [], albumResults = [], error;
                    try {
                        if (currentPage.includes('album.html') && !currentPage.includes('albumId=')) {
                            const res = await fetch(`${API_BASE}/albums?search=${encodeURIComponent(searchTerm)}`);
                            if (!res.ok) throw new Error("Search failed");
                            albumResults = await res.json();
                        } else {
                            const [songsRes, albumsRes] = await Promise.all([
                                fetch(`${API_BASE}/songs?search=${encodeURIComponent(searchTerm)}`),
                                fetch(`${API_BASE}/albums?search=${encodeURIComponent(searchTerm)}`)
                            ]);
                            if (!songsRes.ok || !albumsRes.ok) throw new Error("Search failed");
                            songResults = await songsRes.json();
                            albumResults = await albumsRes.json();
                        }
                    } catch (err) { error = err; }
                    if (error) throw error;

                    if (songResults.length > 0 || albumResults.length > 0) {
                        if (resultsContainer) {
                            resultsContainer.innerHTML = '';
                            window.scrollTo({ top: 0, behavior: 'smooth' });

                            if (currentPage.includes('trending')) {
                                renderTrending(songResults);
                            } else if (currentPage.includes('album.html') && !currentPage.includes('albumId=')) {
                                renderSearchAlbums(albumResults, resultsContainer);
                            } else {
                                // Combined Search Layout (Songs + Albums)
                                if (albumResults.length > 0) {
                                    const h = document.createElement('div');
                                    h.style.gridColumn = '1/-1';
                                    h.innerHTML = `<h3 class="mb-4 mt-2">Albums</h3>`;
                                    resultsContainer.appendChild(h);
                                    renderSearchAlbums(albumResults, resultsContainer);
                                }
                                if (songResults.length > 0) {
                                    const h = document.createElement('div');
                                    h.style.gridColumn = '1/-1';
                                    h.innerHTML = `<h3 class="mb-4 ${albumResults.length > 0 ? 'mt-5' : 'mt-2'}">Songs</h3>`;
                                    resultsContainer.appendChild(h);
                                    renderSearchSongs(songResults, resultsContainer);
                                }
                            }
                        }
                    } else {
                        if (resultsContainer) {
                            resultsContainer.innerHTML = `
                                <div class="text-center py-5" style="width:100%; grid-column: 1/-1;">
                                    <i class="fa-solid fa-music fa-3x mb-3" style="opacity:0.5"></i>
                                    <p class="text-muted">No results found matching "${searchTerm}"</p>
                                </div>
                            `;
                        }
                    }
                } catch (err) {
                    console.error('Search error:', err);
                    if (resultsContainer) resultsContainer.innerHTML = '<p class="text-danger text-center">Error occurred while searching.</p>';
                }
            }, 300);
        });
    }

    if (playBtn) playBtn.addEventListener('click', () => { if (isPlaying) pauseSong(); else playSong(); });
    if (prevBtn) prevBtn.addEventListener('click', () => {
        currentSongIndex = (currentSongIndex - 1 + activePlaylist.length) % activePlaylist.length;
        loadSong(activePlaylist[currentSongIndex]);
        playSong();
    });
    if (nextBtn) nextBtn.addEventListener('click', () => {
        currentSongIndex = (currentSongIndex + 1) % activePlaylist.length;
        loadSong(activePlaylist[currentSongIndex]);
        playSong();
    });

    if (audio) {
        audio.addEventListener('loadedmetadata', () => { durationEl.innerText = formatTime(audio.duration); });
        audio.addEventListener('timeupdate', (e) => {
            const { duration, currentTime } = e.srcElement;
            progressFill.style.width = `${(currentTime / duration) * 100}%`;
            currentTimeEl.innerText = formatTime(currentTime);
            if (duration) durationEl.innerText = formatTime(duration);
        });
        audio.addEventListener('ended', () => { if (nextBtn) nextBtn.click(); });
    }

    if (progressBar) progressBar.addEventListener('click', function (e) {
        audio.currentTime = (e.offsetX / this.clientWidth) * audio.duration;
    });

    if (volumeSlider) volumeSlider.addEventListener('input', (e) => { if (audio) audio.volume = e.target.value / 100; });

    if (closePlayerBtn && playerBar) closePlayerBtn.addEventListener('click', () => {
        playerBar.classList.add('hidden-player');
        pauseSong();
    });

    function formatTime(seconds) {
        const min = Math.floor(seconds / 60);
        const sec = Math.floor(seconds % 60);
        return `${min}:${sec < 10 ? '0' : ''}${sec}`;
    }

    const mobileMenuBtn = document.getElementById('mobile-menu-toggle');
    const mainNav = document.getElementById('main-nav');
    if (mobileMenuBtn && mainNav) {
        mobileMenuBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            mainNav.classList.toggle('active');
            const icon = mobileMenuBtn.querySelector('i');
            if (mainNav.classList.contains('active')) { icon.classList.replace('fa-bars', 'fa-xmark'); }
            else { icon.classList.replace('fa-xmark', 'fa-bars'); }
        });
        document.addEventListener('click', (e) => {
            if (mainNav.classList.contains('active') && !e.target.closest('#main-nav') && !e.target.closest('#mobile-menu-toggle')) {
                mainNav.classList.remove('active');
                mobileMenuBtn.querySelector('i').classList.replace('fa-xmark', 'fa-bars');
            }
        });
        mainNav.addEventListener('click', (e) => {
            if ((e.target.closest('a') || e.target.closest('button')) && !e.target.closest('.dropdown-toggle')) {
                mainNav.classList.remove('active');
                mobileMenuBtn.querySelector('i').classList.replace('fa-xmark', 'fa-bars');
            }
        });
    }

    init();
});
