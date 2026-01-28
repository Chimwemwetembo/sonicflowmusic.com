document.addEventListener('DOMContentLoaded', () => {
    // Determine API Base
    const API_BASE = 'https://sonicflow-music.sonicflow2025.workers.dev/api';
    const albumsContainer = document.getElementById('albums-container');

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

    window.initAlbums = async function () {
        if (!albumsContainer) return;

        try {
            const response = await fetch(`${API_BASE}/albums?limit=20`);
            if (!response.ok) throw new Error('API Error');

            let albums = await response.json();

            // Check for Deep Link
            const urlParams = new URLSearchParams(window.location.search);
            const sharedAlbumId = urlParams.get('albumId');

            if (sharedAlbumId) {
                const exists = albums.find(a => a.id == sharedAlbumId);
                if (!exists) {
                    try {
                        const singleRes = await fetch(`${API_BASE}/albums/single?id=${sharedAlbumId}`);
                        if (singleRes.ok) {
                            const sharedAlbum = await singleRes.json();
                            if (sharedAlbum) albums.unshift(sharedAlbum);
                        }
                    } catch (e) {
                        console.warn('Failed to load shared album:', e);
                    }
                }
            }

            if (albums && albums.length > 0) {
                renderAlbums(albums);
                if (sharedAlbumId) {
                    setTimeout(() => {
                        const targetAlbum = document.getElementById(`album-${sharedAlbumId}`);
                        if (targetAlbum) {
                            targetAlbum.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            targetAlbum.classList.add('spotlight-highlight');
                            setTimeout(() => targetAlbum.classList.remove('spotlight-highlight'), 5000);
                        }
                    }, 800);
                }
            } else {
                albumsContainer.innerHTML = '<div class="text-center w-100 py-5"><p class="text-muted">No albums found yet. Stay tuned!</p></div>';
            }
        } catch (err) {
            console.error('Error fetching albums:', err.message);
            albumsContainer.innerHTML = `<div class="text-center w-100 py-5"><p class="text-danger">Failed to load albums.</p></div>`;
        }
    }

    function renderAlbums(albums) {
        if (!albumsContainer) return;
        albumsContainer.innerHTML = '';
        albums.forEach(album => {
            const wrapper = document.createElement('div');
            wrapper.classList.add('song-wrapper');
            wrapper.id = `album-${album.id}`;

            wrapper.innerHTML = `
                <div class="song-card">
                    <div class="album-art">
                        <img src="${album.cover_image_url || 'https://via.placeholder.com/150'}" alt="${escapeHTML(album.album_name)}">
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
                        <i class="fa-solid fa-download"></i> Download
                    </button>
                    <button class="view-album-tracks" style="padding: 0.5rem 1rem; font-size: 0.8rem; border-radius: 20px; background: rgba(255,255,255,0.1); color: #fff; width: 100%; margin-top: 5px;">
                        <i class="fa-solid fa-list"></i> View Tracks
                    </button>
                </div>
            `;

            wrapper.querySelector('.share-album-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                shareAlbum(album);
            });

            const downloadBtn = wrapper.querySelector('.download-album');
            downloadBtn.addEventListener('click', () => {
                if (typeof window.downloadAlbumAsZip === 'function') {
                    window.downloadAlbumAsZip(album, downloadBtn);
                } else {
                    console.error('downloadAlbumAsZip not found in window');
                }
            });

            wrapper.querySelector('.view-album-tracks').addEventListener('click', () => {
                if (window.showAlbumTracks) window.showAlbumTracks(album);
            });

            wrapper.querySelector('.song-card').addEventListener('click', () => {
                if (window.showAlbumTracks) window.showAlbumTracks(album);
            });

            albumsContainer.appendChild(wrapper);
        });
    }

    async function shareAlbum(album) {
        const shareUrl = `${window.location.origin}${window.location.pathname}?albumId=${album.id}`;
        try {
            await navigator.clipboard.writeText(shareUrl);
            if (window.showToast) window.showToast(`Album link copied to clipboard!`, 'success');
        } catch (err) {
            if (window.showToast) window.showToast('Link: ' + shareUrl, 'info');
        }
    }

    // Expose globally
    window.renderAlbums = renderAlbums;

    initAlbums();
});
