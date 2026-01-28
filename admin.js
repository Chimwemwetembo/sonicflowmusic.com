console.log("Admin JS starting...");

// Configuration
const DEFAULT_API = 'https://sonicflow-music.sonicflow2025.workers.dev';
const savedBase = localStorage.getItem('api_base_url');

// Determine API Base: 
// 1. If we are on the live site (pages.dev or .com), FORCE the production API.
// 2. Otherwise default to savedBase or DEFAULT_API.
const isProduction = window.location.hostname.includes('pages.dev') || window.location.hostname.includes('sonicflowmusic.com');
const API_BASE = (isProduction ? DEFAULT_API : (savedBase ? savedBase : DEFAULT_API)) + '/api';
// Hardcoded R2 Public Access URL
const R2_PUBLIC_BASE = 'https://pub-49006864425e437c8365ba140eea4ffd.r2.dev';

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

// --- UI Helpers ---
function showToast(message, type = 'info') {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icons = { success: 'fa-circle-check', error: 'fa-circle-exclamation', info: 'fa-circle-info', warning: 'fa-triangle-exclamation' };
    toast.innerHTML = `<i class="fa-solid ${icons[type] || icons.info} toast-icon"></i><span>${escapeHTML(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => toast.classList.add('show'), 100);
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => { if (container.contains(toast)) container.removeChild(toast); }, 500);
    }, 4000);
}

// Helper: Centralized API Error Handling
async function handleApiError(res) {
    if (res.ok) return res;

    // 429: Too Many Requests -> Redirect to Discover
    if (res.status === 429) {
        window.location.href = 'index.html'; // SonicFlowMusic.com/index.html
        throw new Error("System busy. Redirecting...");
    }

    // 401: Unauthorized -> Login
    if (res.status === 401) {
        localStorage.removeItem('admin_token');
        window.location.href = 'login.html';
        throw new Error("Session expired. Please log in again.");
    }

    // 500: Server Error -> Masking
    if (res.status === 500) {
        throw new Error("Internal System Error. Please contact support.");
    }

    // Others: Try to get JSON error message
    let errorMessage = `Request failed (${res.status})`;
    try {
        const data = await res.json();
        if (data && data.error) errorMessage = data.error;
    } catch (e) {
        // Fallback to text if strictly needed, or just status
    }

    throw new Error(errorMessage);
}

// Deprecated: checkAuth is now subsumed by handleApiError. 
// Keeping simple alias just in case, but refactoring to use handleApiError is preferred.
const checkAuth = handleApiError;


// Main Initialization
document.addEventListener('DOMContentLoaded', () => {
    console.log('DOM Ready');

    // 1. Auth Check
    const token = localStorage.getItem('admin_token');
    if (!token) {
        window.location.href = 'login.html';
        return;
    }

    // 2. Setup Events
    setupMobileMenu();
    setupFormToggle();
    setupUploadHandler();
    setupSongsList();
    setupCarousel();

    // 3. Initial Fetch
    fetchSongs();
    fetchAlbums(); // Fetch Albums
    fetchCarouselSlides(); // Now using API
});

// --- UI Helpers ---

function setupMobileMenu() {
    const mobileMenuBtn = document.getElementById('mobile-menu-toggle');
    const mainNav = document.getElementById('main-nav');
    if (!mobileMenuBtn || !mainNav) return;

    mobileMenuBtn.addEventListener('click', () => {
        mainNav.classList.toggle('active');
        const icon = mobileMenuBtn.querySelector('i');
        icon.className = mainNav.classList.contains('active') ? 'fa-solid fa-xmark' : 'fa-solid fa-bars';
    });
}

function setupFormToggle() {
    const releaseTypeInputs = document.querySelectorAll('input[name="releaseType"]');
    const albumNameGroup = document.getElementById('album-name-group');
    const releaseDateGroup = document.getElementById('release-date-group');
    const titleGroup = document.getElementById('title-group');
    const durationRow = document.getElementById('duration-row');
    const audioHelp = document.getElementById('audio-help');
    const audioInput = document.getElementById('audio');
    const submitBtn = document.getElementById('submitBtn');

    if (!releaseTypeInputs.length) return;

    releaseTypeInputs.forEach(input => {
        input.addEventListener('change', (e) => {
            const type = e.target.value;
            const isAlbum = type === 'album';

            if (isAlbum) {
                albumNameGroup.classList.remove('hidden');
                releaseDateGroup.classList.remove('hidden');
                titleGroup.classList.add('hidden');
                durationRow.classList.add('hidden');
                audioHelp.classList.remove('hidden');
                audioInput.multiple = true;
                submitBtn.textContent = 'Save Album (Upload)';

                document.getElementById('title').required = false;
                document.getElementById('duration').required = false;
                document.getElementById('albumName').required = true;
                document.getElementById('releaseDate').required = true;
            } else {
                albumNameGroup.classList.add('hidden');
                releaseDateGroup.classList.add('hidden');
                titleGroup.classList.remove('hidden');
                durationRow.classList.remove('hidden');
                audioHelp.classList.add('hidden');
                audioInput.multiple = false;
                submitBtn.textContent = 'Save Song (Upload)';

                document.getElementById('title').required = true;
                document.getElementById('duration').required = true;
                document.getElementById('albumName').required = false;
                document.getElementById('releaseDate').required = false;
            }
        });
    });
}

// --- Upload Logic ---

function setupUploadHandler() {
    const songForm = document.getElementById('songForm');
    if (!songForm) return;

    const submitBtn = document.getElementById('submitBtn');
    const statusDiv = document.getElementById('upload-status');
    let isUploading = false;

    songForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        console.log("Form Submit Detected");

        if (isUploading) return;

        // R2 Check (Hardcoded now, so no prompt needed)
        // if (!R2_PUBLIC_BASE) ...

        const token = localStorage.getItem('admin_token');
        const releaseType = document.querySelector('input[name="releaseType"]:checked').value;
        const artist = document.getElementById('artist').value;
        const category = document.getElementById('category').value;
        const coverFile = document.getElementById('cover').files[0];
        const audioFiles = document.getElementById('audio').files;

        if (audioFiles.length === 0 || !coverFile) {
            updateStatus('❌ Please select files correctly.', true);
            return;
        }

        try {
            isUploading = true;
            submitBtn.disabled = true;
            updateStatus('Starting upload...', false);

            // Upload Helper
            const uploadToR2 = async (file, folder) => {
                updateStatus(`Uploading ${file.name}...`, false);
                const cleanName = file.name.replace(/[^a-zA-Z0-9.]/g, '_');
                const key = `${folder}/${Date.now()}-${cleanName}`;

                const res = await fetch(`${API_BASE}/admin/upload?filename=${key}`, {
                    method: 'PUT',
                    headers: { 'Authorization': `Bearer ${token}` },
                    body: file
                });
                await handleApiError(res);
                return `${R2_PUBLIC_BASE}/${key}`;
            };

            const coverUrl = await uploadToR2(coverFile, 'covers');

            if (releaseType === 'single') {
                updateStatus('Saving song details...', false);
                const title = document.getElementById('title').value;
                const audioFile = audioFiles[0];
                const audioUrl = await uploadToR2(audioFile, 'audio');

                const res = await fetch(`${API_BASE}/admin/songs`, {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        title, artist, category, cover_url: coverUrl, audio_url: audioUrl, album_name: null
                    })
                });
                await handleApiError(res);

            } else {
                updateStatus('Saving album details...', false);
                const albumName = document.getElementById('albumName').value;

                // 1. Create Album
                const albRes = await fetch(`${API_BASE}/admin/albums`, {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        album_name: albumName, artist_name: artist, cover_image_url: coverUrl
                    })
                });
                await handleApiError(albRes);

                // 2. Upload Tracks
                for (let i = 0; i < audioFiles.length; i++) {
                    const file = audioFiles[i];
                    updateStatus(`Uploading track ${i + 1}/${audioFiles.length}...`, false);
                    const trackTitle = file.name.split('.').slice(0, -1).join('.');
                    const audioUrl = await uploadToR2(file, 'audio');

                    const trackRes = await fetch(`${API_BASE}/admin/songs`, {
                        method: 'POST',
                        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            title: trackTitle, artist, category, cover_url: coverUrl, audio_url: audioUrl, album_name: albumName
                        })
                    });
                    await handleApiError(trackRes);
                }
            }

            updateStatus('✅ Upload Complete!', false, '#51cf66');
            setTimeout(() => {
                songForm.reset();
                if (statusDiv) statusDiv.style.display = 'none';
                fetchSongs();
            }, 2000);

        } catch (err) {
            console.error(err);
            updateStatus('❌ Error: ' + err.message, true);
        } finally {
            isUploading = false;
            submitBtn.disabled = false;
        }
    });

    function updateStatus(msg, isError, colorOverride) {
        if (!statusDiv) return;
        statusDiv.style.display = 'block';
        statusDiv.innerHTML = msg;
        statusDiv.style.color = colorOverride ? colorOverride : (isError ? '#ff6b6b' : '#fff');
        if (!isError && !colorOverride) statusDiv.style.background = 'rgba(255,255,255,0.1)';
    }
}

// --- Songs List ---

let allSongs = [];

async function fetchSongs() {
    const songsTableBody = document.getElementById('songsTableBody');
    if (!songsTableBody) return;

    songsTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Loading...</td></tr>';

    try {
        const res = await fetch(`${API_BASE}/songs?limit=100`);
        if (!res.ok) throw new Error("Failed to fetch");
        allSongs = await res.json();
        renderSongsTable(allSongs);
    } catch (err) {
        songsTableBody.innerHTML = `<tr><td colspan="5" style="text-align:center; color:red;">
            <strong>Error loading songs:</strong><br>
            ${escapeHTML(err.message)}
        </td></tr>`;
        console.error("Fetch Error:", err);
    }
}

function renderSongsTable(songs) {
    const songsTableBody = document.getElementById('songsTableBody');
    songsTableBody.innerHTML = '';

    if (songs.length === 0) {
        songsTableBody.innerHTML = '<tr><td colspan="5" style="text-align:center;">No songs found.</td></tr>';
        return;
    }

    songs.forEach(song => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><img src="${song.cover_url}" class="table-thumb" style="width:40px; height:40px; border-radius:4px;"></td>
            <td>
                <div style="font-weight:600;">${escapeHTML(song.title)}</div>
                <div style="font-size:0.8rem; opacity:0.7;">${escapeHTML(song.artist)}</div>
            </td>
            <td>${escapeHTML(song.category)}</td>
            <td>${(song.plays || 0).toLocaleString()}</td>
            <td style="text-align: center;">
                <button class="action-btn favorite-btn ${song.is_favorite ? 'active' : ''}" data-id="${song.id}" title="Toggle Fan Favourite" style="color: ${song.is_favorite ? '#ffd700' : 'rgba(255,255,255,0.5)'};">
                    <i class="${song.is_favorite ? 'fa-solid' : 'fa-regular'} fa-star"></i>
                </button>
            </td>
            <td>
                <button class="action-btn delete" data-id="${song.id}"><i class="fa-solid fa-trash"></i></button>
            </td>
        `;
        songsTableBody.appendChild(tr);
    });

    document.querySelectorAll('.delete').forEach(btn => {
        btn.addEventListener('click', handleDelete);
    });

    document.querySelectorAll('.favorite-btn').forEach(btn => {
        btn.addEventListener('click', handleFavoriteToggle);
    });
}

function setupSongsList() {
    const searchInput = document.getElementById('admin-search-input');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            const term = e.target.value.toLowerCase();
            const filtered = allSongs.filter(s =>
                s.title.toLowerCase().includes(term) || s.artist.toLowerCase().includes(term)
            );
            renderSongsTable(filtered);
        });
    }
}

async function handleFavoriteToggle(e) {
    const btn = e.currentTarget;
    const id = btn.getAttribute('data-id');
    const token = localStorage.getItem('admin_token');
    const icon = btn.querySelector('i');

    // Optimistic Update
    const song = allSongs.find(s => s.id == id);
    if (!song) return;

    const newState = !song.is_favorite;
    song.is_favorite = newState; // Update local state

    // Update UI
    if (newState) {
        btn.style.color = '#ffd700';
        icon.classList.remove('fa-regular');
        icon.classList.add('fa-solid');
    } else {
        btn.style.color = 'rgba(255,255,255,0.5)';
        icon.classList.remove('fa-solid');
        icon.classList.add('fa-regular');
    }

    try {
        const res = await fetch(`${API_BASE}/admin/toggle-favorite`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ id: id, is_favorite: newState })
        });
        await handleApiError(res);
        console.log(`Song ${id} favorited: ${newState}`);
    } catch (err) {
        showToast("Action failed: " + err.message, "error");
        // Revert UI
        song.is_favorite = !newState;
        if (!newState) { // It WAS active, so revert to active
            btn.style.color = '#ffd700';
            icon.classList.remove('fa-regular');
            icon.classList.add('fa-solid');
        } else {
            btn.style.color = 'rgba(255,255,255,0.5)';
            icon.classList.remove('fa-solid');
            icon.classList.add('fa-regular');
        }
    }
}

async function handleDelete(e) {
    if (!confirm("Delete this song?")) return;
    const btn = e.currentTarget;
    const id = btn.getAttribute('data-id');
    const token = localStorage.getItem('admin_token');

    console.log(`[Admin] Attempting to delete song ID: ${id}`);

    try {
        const res = await fetch(`${API_BASE}/admin/songs?id=${id}`, {
            method: 'DELETE',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });
        await handleApiError(res);

        console.log(`[Admin] Successfully deleted song ID: ${id}`);
        btn.closest('tr').remove();
        allSongs = allSongs.filter(s => s.id != id);
        showToast("Song deleted", "success");
    } catch (err) {
        console.error("[Admin] Network error during deletion:", err);
        showToast("Network error: Could not reach API", "error");
    }
}

// --- Carousel ---

async function fetchCarouselSlides() {
    try {
        const res = await fetch(`${API_BASE}/carousel`);
        if (!res.ok) return;
        const slides = await res.json();

        // Map slides to the 3 fixed slots in UI
        const slots = document.querySelectorAll('.carousel-slot');
        slots.forEach((slot, index) => {
            const slide = slides[index];
            if (slide) {
                const img = slot.querySelector('.slot-img');
                const placeholder = slot.querySelector('.placeholder-text');
                const titleInput = slot.querySelector('.slot-title');
                const captionInput = slot.querySelector('.slot-caption');
                const idInput = slot.querySelector('.slot-id');

                img.src = slide.image_url;
                img.classList.remove('hidden');
                if (placeholder) placeholder.style.display = 'none';

                titleInput.value = slide.title || '';
                captionInput.value = slide.subtitle || '';
                idInput.value = slide.id;
            }
        });
    } catch (err) {
        console.warn("Carousel fetch failed", err);
    }
}

function setupCarousel() {
    const saveBtn = document.getElementById('saveCarouselBtn');
    const slots = document.querySelectorAll('.carousel-slot');

    if (!saveBtn) return;

    // Handle Image Preview
    slots.forEach(slot => {
        const fileInput = slot.querySelector('.slot-file-input');
        const img = slot.querySelector('.slot-img');
        const placeholder = slot.querySelector('.placeholder-text');

        fileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (file) {
                const reader = new FileReader();
                reader.onload = (event) => {
                    img.src = event.target.result;
                    img.classList.remove('hidden');
                    if (placeholder) placeholder.style.display = 'none';
                };
                reader.readAsDataURL(file);
            }
        });
    });

    saveBtn.addEventListener('click', async () => {
        const token = localStorage.getItem('admin_token');
        const originalContent = saveBtn.innerHTML;

        try {
            saveBtn.disabled = true;
            saveBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';

            for (const slot of slots) {
                const fileInput = slot.querySelector('.slot-file-input');
                const title = slot.querySelector('.slot-title').value;
                const caption = slot.querySelector('.slot-caption').value;
                const id = slot.querySelector('.slot-id').value;
                const img = slot.querySelector('.slot-img');

                let imageUrl = img.src;

                // Check if we need to upload a new image
                if (fileInput.files[0]) {
                    const file = fileInput.files[0];
                    const cleanName = file.name.replace(/[^a-zA-Z0-9.]/g, '_');
                    const key = `carousel/${Date.now()}-${cleanName}`;

                    const uploadRes = await fetch(`${API_BASE}/admin/upload?filename=${key}`, {
                        method: 'PUT',
                        headers: { 'Authorization': `Bearer ${token}` },
                        body: file
                    });
                    await handleApiError(uploadRes);
                    imageUrl = `${R2_PUBLIC_BASE}/${key}`;
                }

                // Skip if no image and no title (empty slot)
                if (!imageUrl || imageUrl.includes('data:')) {
                    if (!fileInput.files[0] && !id) continue;
                }

                // Save Metadata
                const saveRes = await fetch(`${API_BASE}/admin/carousel`, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        id: id || null,
                        image_url: imageUrl,
                        title: title,
                        subtitle: caption
                    })
                });
                await handleApiError(saveRes);
            }

            showToast("Carousel updated successfully!", "success");
            fetchCarouselSlides(); // Refresh
        } catch (err) {
            console.error(err);
            showToast("Error saving carousel: " + err.message, "error");
        } finally {
            saveBtn.disabled = false;
            saveBtn.innerHTML = originalContent;
        }
    });
}

// --- Albums List (New) ---

async function fetchAlbums() {
    const albumsTableBody = document.getElementById('albumsTableBody');
    if (!albumsTableBody) return;

    albumsTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center;">Loading...</td></tr>';

    try {
        const res = await fetch(`${API_BASE}/albums?limit=50`);
        if (!res.ok) throw new Error("Failed to fetch albums");
        const albums = await res.json();
        renderAlbumsTable(albums);
    } catch (err) {
        albumsTableBody.innerHTML = `<tr><td colspan="4" style="text-align:center; color:red;">Error: ${escapeHTML(err.message)}</td></tr>`;
    }
}

function renderAlbumsTable(albums) {
    const albumsTableBody = document.getElementById('albumsTableBody');
    albumsTableBody.innerHTML = '';

    if (!albums || albums.length === 0) {
        albumsTableBody.innerHTML = '<tr><td colspan="4" style="text-align:center;">No albums found.</td></tr>';
        return;
    }

    albums.forEach(album => {
        const tr = document.createElement('tr');
        // Check release_date or created_at
        const dateStr = album.release_date || album.created_at || '';
        const dateDisplay = dateStr ? new Date(dateStr).toLocaleDateString() : '-';

        tr.innerHTML = `
            <td><img src="${album.cover_image_url || 'https://via.placeholder.com/40'}" class="table-thumb" style="width:40px; height:40px; border-radius:4px;"></td>
            <td>
                <div style="font-weight:600;">${escapeHTML(album.album_name)}</div>
                <div style="font-size:0.8rem; opacity:0.7;">${escapeHTML(album.artist_name)}</div>
            </td>
            <td>${dateDisplay}</td>
            <td>
                <button class="action-btn delete-album" data-id="${album.id}"><i class="fa-solid fa-trash"></i></button>
            </td>
        `;
        albumsTableBody.appendChild(tr);
    });

    document.querySelectorAll('.delete-album').forEach(btn => {
        btn.addEventListener('click', handleAlbumDelete);
    });
}

async function handleAlbumDelete(e) {
    if (!confirm("Delete this album? All songs in this album will also be deleted.")) return;
    const btn = e.currentTarget;
    const id = btn.getAttribute('data-id');
    const token = localStorage.getItem('admin_token');

    console.log(`[Admin] Attempting to delete album ID: ${id}`);

    try {
        const res = await fetch(`${API_BASE}/admin/albums?id=${id}`, {
            method: 'DELETE',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });
        await handleApiError(res);

        console.log(`[Admin] Successfully deleted album ID: ${id}`);
        showToast("Album and tracks deleted", "success");
        fetchSongs(); // Refresh the list
        fetchAlbums(); // Refresh albums list too
    } catch (err) {
        console.error("[Admin] Network error during album deletion:", err);
        showToast("Network error: Could not reach API", "error");
    }
}
