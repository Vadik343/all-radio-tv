var API_SERVERS = [
    'https://all.api.radio-browser.info/json/stations/',
    'https://at1.api.radio-browser.info/json/stations/',
    'https://nl1.api.radio-browser.info/json/stations/',
    'https://de1.api.radio-browser.info/json/stations/'
];

// Вспомогательная функция для одного запроса с таймаутом
function fetchWithTimeout(url) {
    return new Promise(function(resolve, reject) {
        var controller = new AbortController();
        var timeoutId = setTimeout(function() { controller.abort(); }, 6000);
        fetch(url, { signal: controller.signal })
            .then(function(res) {
                clearTimeout(timeoutId);
                if (!res.ok) throw new Error('Ошибка сервера');
                return res.json();
            })
            .then(resolve)
            .catch(reject);
    });
}
function fetchFromAPI(path) {
    return new Promise(function(resolve, reject) {
        var serverIndex = 0;
        
        function tryNextServer() {
            if (serverIndex >= API_SERVERS.length) {
                reject(new Error('Все серверы API недоступны'));
                return;
            }
            
            var fullUrl = API_SERVERS[serverIndex] + path;
            var encodedUrl = encodeURIComponent(fullUrl);
            
            // Пробуем напрямую, затем через один проверенный прокси
            fetchWithTimeout(fullUrl)
                .then(resolve)
                .catch(function() {
                    var proxyUrl = 'https://api.allorigins.win/raw?url=' + encodedUrl;
                    fetchWithTimeout(proxyUrl)
                        .then(resolve)
                        .catch(function() {
                            serverIndex++;
                            tryNextServer();
                        });
                });
        }
        tryNextServer();
    });
}
var CATEGORIES = [
    { id: 'fav',     title: '⭐ Избранное' },
    { id: 'ru_top',  title: 'Топ России',   query: 'bycountrycodeexact/RU?order=clickcount&reverse=true&limit=60&hidebroken=true' },
    { id: 'pop',     title: 'Поп / Хиты',   query: 'search?countrycode=RU&tag=pop&order=clickcount&reverse=true&limit=45&hidebroken=true' },
    { id: 'dance',   title: 'Танцевальная', query: 'search?countrycode=RU&tag=dance&order=clickcount&reverse=true&limit=45&hidebroken=true' },
    { id: 'rock',    title: 'Рок',          query: 'search?countrycode=RU&tag=rock&order=clickcount&reverse=true&limit=45&hidebroken=true' },
    { id: 'chill',   title: 'Релакс / Джаз',query: 'search?countrycode=RU&tag=chillout&order=clickcount&reverse=true&limit=45&hidebroken=true' },
    { id: 'news',    title: 'Разговорное',  query: 'search?countrycode=RU&tag=news&order=clickcount&reverse=true&limit=30&hidebroken=true' },
    { id: 'world',   title: 'Мировые хиты', query: 'topclick/45?hidebroken=true' },
    { id: 'search',  title: '🔍 Поиск' }
];

var tabsContainer = document.getElementById('tabs');
var stationsContainer = document.getElementById('stations');
var searchBar = document.getElementById('search-bar');
var searchInput = document.getElementById('search-input');
var player = document.getElementById('player');
var statusEl = document.getElementById('status');
var playerLogo = document.getElementById('player-logo');
var currentNameEl = document.getElementById('current-station-name');
var stationSubEl = document.getElementById('station-sub');
var volFill = document.getElementById('vol-fill');
var volText = document.getElementById('vol-text');
var screensaver = document.getElementById('screensaver');
var ssFloater = document.getElementById('ss-floater');
var ssLogo = document.getElementById('ss-logo');
var ssName = document.getElementById('ss-name');
var ssGenre = document.getElementById('ss-genre');
var ssTime = document.getElementById('ss-time');

var activeCatIndex = 1; 
var focusZone = 'GRID'; 
var tabFocusIndex = 1;
var gridFocusIndex = 0;
var pageOffset = 0;
var PAGE_SIZE = 15;

var currentList = [];
var playingStation = null;
var reconnectTimer = null;
var idleTimer = null;
var ssMoveTimer = null;

// Безопасная работа с localStorage
function safeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
}
function safeSet(key, val) {
    try { localStorage.setItem(key, val); } catch (e) {}
}

var favorites = [];
try {
    favorites = JSON.parse(safeGet('allradio_favs')) || [];
} catch (e) { favorites = []; }

var savedVolume = parseFloat(safeGet('allradio_vol'));
var volume = !isNaN(savedVolume) ? Math.min(1, Math.max(0, savedVolume)) : 1.0;

function applyVolume() {
    player.volume = volume;
    var pct = Math.round(volume * 100);
    volFill.style.width = pct + '%';
    volText.textContent = pct + '%';
    safeSet('allradio_vol', volume.toFixed(2));
}

function isFavorite(uuid) {
    return favorites.some(function(item) { return item.stationuuid === uuid; });
}

function toggleFavorite(st) {
    if (!st) return;
    var idx = -1;
    favorites.forEach(function(item, i) {
        if (item.stationuuid === st.stationuuid) idx = i;
    });
    if (idx !== -1) {
        favorites.splice(idx, 1);
    } else {
        favorites.unshift(st);
    }
    safeSet('allradio_favs', JSON.stringify(favorites));
    if (CATEGORIES[activeCatIndex].id === 'fav') {
        currentList = favorites.slice();
    }
    renderGrid();
}

function renderTabs() {
    tabsContainer.innerHTML = '';
    CATEGORIES.forEach(function(cat, i) {
        var btn = document.createElement('button');
        btn.className = 'tab-btn';
        if (i === activeCatIndex) btn.classList.add('active-cat');
        if (focusZone === 'TABS' && i === tabFocusIndex) btn.classList.add('focused');
        btn.textContent = cat.title;
        btn.addEventListener('click', function() {
            selectCategory(i);
        });
        tabsContainer.appendChild(btn);
    });
}

function selectCategory(index) {
    activeCatIndex = index;
    tabFocusIndex = index;
    pageOffset = 0;
    gridFocusIndex = 0;
    renderTabs();

    var cat = CATEGORIES[index];
    searchBar.classList.toggle('visible', cat.id === 'search');

    if (cat.id === 'fav') {
        currentList = favorites.slice();
        renderGrid();
        return;
    }

    if (cat.id === 'search') {
        currentList = [];
        renderGrid('Введите название в поле выше и нажмите Enter');
        searchInput.focus();
        return;
    }

    stationsContainer.innerHTML = '<div class="empty-msg">Загрузка радиостанций...</div>';
    
    // ИСПРАВЛЕНО: убран двойной вызов .json()
    fetchFromAPI(cat.query)
        .then(function(data) {
            var seen = {};
            currentList = data.filter(function(st) {
                var key = st.name.trim().toLowerCase();
                if (!st.url_resolved || seen[key]) return false;
                seen[key] = true;
                return true;
            });
            renderGrid();
        })
        .catch(function() {
            stationsContainer.innerHTML = '<div class="empty-msg">Ошибка загрузки. Проверьте интернет на ТВ.</div>';
        });
}

function renderGrid(customEmptyText) {
    stationsContainer.innerHTML = '';
    var slice = currentList.slice(pageOffset, pageOffset + PAGE_SIZE);

    if (slice.length === 0) {
        var msg = customEmptyText || (CATEGORIES[activeCatIndex].id === 'fav'
            ? 'Список избранного пуст. Нажмите «0» на станции, чтобы добавить её сюда.'
            : 'Станции не найдены');
        stationsContainer.innerHTML = '<div class="empty-msg">' + msg + '</div>';
        return;
    }

    slice.forEach(function(st, i) {
        var btn = document.createElement('button');
        btn.className = 'station-btn';
        if (focusZone === 'GRID' && i === gridFocusIndex) btn.classList.add('focused');
        if (playingStation && playingStation.stationuuid === st.stationuuid && !player.paused) {
            btn.classList.add('playing');
        }

        var logoHtml = st.favicon
            ? '<img class="st-logo" src="' + st.favicon + '" onerror="this.style.display=\'none\'">'
            : '<div class="st-logo" style="display:flex;align-items:center;justify-content:center;font-size:24px;">📻</div>';

        var starHtml = isFavorite(st.stationuuid) ? '<span class="fav-star">★</span>' : '';
        var bitrateText = st.bitrate ? (st.bitrate + ' kbps') : 'Эфир';
        var tagText = (st.tags || '').split(',')[0] || st.countrycode || 'Radio';

        btn.innerHTML =
            '<div class="card-top">' + logoHtml + '<div class="st-name">' + st.name.trim() + starHtml + '</div></div>' +
            '<div class="st-meta"><span>' + tagText + '</span><span>' + bitrateText + '</span></div>';

        btn.addEventListener('click', function() {
            focusZone = 'GRID';
            gridFocusIndex = i;
            renderTabs();
            renderGrid();
            playStation(st);
        });

        stationsContainer.appendChild(btn);
    });
}

function playStation(st) {
    if (playingStation && playingStation.stationuuid === st.stationuuid) {
        if (player.paused) player.play().catch(function() {});
        else player.pause();
        renderGrid();
        return;
    }

    playingStation = st;
    safeSet('allradio_last', JSON.stringify(st));

    currentNameEl.textContent = st.name.trim();
    ssName.textContent = st.name.trim();
    var info = ((st.tags || '').split(',')[0] || 'Прямой эфир') + (st.bitrate ? ' • ' + st.bitrate + ' kbps' : '');
    stationSubEl.textContent = info;
    ssGenre.textContent = info;
    statusEl.textContent = '⏳';

    if (st.favicon) {
        playerLogo.src = st.favicon; playerLogo.style.display = 'block';
        ssLogo.src = st.favicon; ssLogo.style.display = 'block';
    } else {
        playerLogo.style.display = 'none'; ssLogo.style.display = 'none';
    }

    player.src = st.url_resolved;
    player.play().catch(function() {
        statusEl.textContent = '⏸';
        stationSubEl.textContent = 'Нажмите ОК на пульте для запуска звука';
    });

    // ИСПРАВЛЕНО: используем fetchFromAPI вместо несуществующей API_BASE
    fetchFromAPI('../url/' + st.stationuuid).catch(function() {});
    renderGrid();
}

player.addEventListener('playing', function() { statusEl.textContent = '▶'; clearTimeout(reconnectTimer); renderGrid(); });
player.addEventListener('pause', function() { statusEl.textContent = '⏸'; renderGrid(); });
player.addEventListener('waiting', function() { if (!player.paused) statusEl.textContent = '⏳'; });
player.addEventListener('error', function() {
    if (!playingStation) return;
    statusEl.textContent = '🔄';
    stationSubEl.textContent = 'Переподключение к потоку...';
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(function() {
        player.src = playingStation.url_resolved;
        player.play().catch(function() {});
    }, 3500);
});

searchInput.addEventListener('keydown', function(ev) {
    if (ev.keyCode === 13) {
        var q = searchInput.value.trim();
        if (!q) return;
        searchInput.blur();
        focusZone = 'GRID';
        stationsContainer.innerHTML = '<div class="empty-msg">Поиск: ' + q + '...</div>';
        
        // ИСПРАВЛЕНО: убрали "...", добавили encodeURIComponent(q) и убрали двойной .json()
        fetchFromAPI('search?name=' + encodeURIComponent(q) + '&order=clickcount&reverse=true&limit=45&hidebroken=true')
            .then(function(data) {
                currentList = data.filter(function(st) { return Boolean(st.url_resolved); });
                pageOffset = 0;
                gridFocusIndex = 0;
                renderGrid('По запросу «' + q + '» ничего не найдено');
            })
            .catch(function() {
                renderGrid('Ошибка при поиске');
            });
    }
});

function moveGrid(dir) {
    var btns = Array.prototype.slice.call(document.querySelectorAll('.station-btn'));
    if (btns.length === 0) { focusZone = 'TABS'; renderTabs(); return; }
    if (dir === 'UP' && gridFocusIndex < 5) {
        focusZone = 'TABS';
        renderTabs();
        renderGrid();
        return;
    }
    var next = gridFocusIndex;
    if (dir === 'RIGHT') {
        if (gridFocusIndex < btns.length - 1) next = gridFocusIndex + 1;
        else if (pageOffset + PAGE_SIZE < currentList.length) {
            pageOffset += PAGE_SIZE; gridFocusIndex = 0; renderGrid(); return;
        }
    } else if (dir === 'LEFT') {
        if (gridFocusIndex > 0) next = gridFocusIndex - 1;
        else if (pageOffset > 0) {
            pageOffset -= PAGE_SIZE; gridFocusIndex = PAGE_SIZE - 1; renderGrid(); return;
        }
    } else if (dir === 'DOWN') {
        if (gridFocusIndex + 5 < btns.length) next = gridFocusIndex + 5;
        else if (pageOffset + PAGE_SIZE < currentList.length) {
            pageOffset += PAGE_SIZE; gridFocusIndex = Math.min(gridFocusIndex % 5, currentList.length - pageOffset - 1); renderGrid(); return;
        }
    } else if (dir === 'UP') {
        if (gridFocusIndex - 5 >= 0) next = gridFocusIndex - 5;
    }
    gridFocusIndex = next;
    renderGrid();
}

function resetIdleTimer() {
    if (screensaver.classList.contains('active')) {
        screensaver.classList.remove('active');
        clearInterval(ssMoveTimer);
    }
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function() {
        if (player.paused) return;
        screensaver.classList.add('active');
        moveScreensaver();
        ssMoveTimer = setInterval(moveScreensaver, 9000);
    }, 45000);
}

function moveScreensaver() {
    var x = Math.floor(Math.random() * Math.max(100, window.innerWidth - 820));
    var y = Math.floor(Math.random() * Math.max(100, window.innerHeight - 220));
    ssFloater.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
}

function updateClock() {
    var now = new Date();
    var str = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    document.getElementById('clock').textContent = str;
    ssTime.textContent = str;
}

document.addEventListener('keydown', function(ev) {
    if (document.activeElement === searchInput) return;
    var wasSS = screensaver.classList.contains('active');
    resetIdleTimer();
    if (wasSS) { ev.preventDefault(); return; }
    var slice = currentList.slice(pageOffset, pageOffset + PAGE_SIZE);
    
    switch (ev.keyCode) {
        case 37: // Left
            if (focusZone === 'TABS') {
                tabFocusIndex = (tabFocusIndex - 1 + CATEGORIES.length) % CATEGORIES.length;
                renderTabs();
            } else { moveGrid('LEFT'); }
            ev.preventDefault(); break;
        case 39: // Right
            if (focusZone === 'TABS') {
                tabFocusIndex = (tabFocusIndex + 1) % CATEGORIES.length;
                renderTabs();
            } else { moveGrid('RIGHT'); }
            ev.preventDefault(); break;
        case 38: // Up
            if (focusZone === 'GRID') moveGrid('UP');
            ev.preventDefault(); break;
        case 40: // Down
            if (focusZone === 'TABS') {
                if (slice.length > 0) { focusZone = 'GRID'; gridFocusIndex = 0; renderTabs(); renderGrid(); }
                else if (CATEGORIES[activeCatIndex].id === 'search') { searchInput.focus(); }
            } else { moveGrid('DOWN'); }
            ev.preventDefault(); break;
        case 13: // OK
            if (focusZone === 'TABS') {
                selectCategory(tabFocusIndex);
            } else if (slice[gridFocusIndex]) {
                playStation(slice[gridFocusIndex]);
            }
            ev.preventDefault(); break;
        case 48:  // Кнопка 0
        case 405: // Жёлтая кнопка
            if (focusZone === 'GRID' && slice[gridFocusIndex]) {
                toggleFavorite(slice[gridFocusIndex]);
            }
            ev.preventDefault(); break;
        case 427: // CH+
        case 33:  // PageUp
            if (pageOffset + PAGE_SIZE < currentList.length) {
                pageOffset += PAGE_SIZE; gridFocusIndex = 0; renderGrid();
            }
            ev.preventDefault(); break;
        case 428: // CH-
        case 34:  // PageDown
            if (pageOffset > 0) {
                pageOffset -= PAGE_SIZE; gridFocusIndex = 0; renderGrid();
            }
            ev.preventDefault(); break;
        case 447: case 187:
            volume = Math.min(1, volume + 0.1); applyVolume(); ev.preventDefault(); break;
        case 448: case 189:
            volume = Math.max(0, volume - 0.1); applyVolume(); ev.preventDefault(); break;
        case 461: case 8: // Back
            if (!player.paused) player.pause();
            else if (typeof window.close === 'function') window.close();
            ev.preventDefault(); break;
    }
});

// Запуск
applyVolume();
updateClock();
setInterval(updateClock, 10000);
resetIdleTimer();

try {
    var lastSaved = JSON.parse(safeGet('allradio_last') || 'null');
    if (lastSaved && lastSaved.url_resolved) playStation(lastSaved);
} catch (e) {}
// Резервный список станций, если API недоступен
var FALLBACK_STATIONS = [
    { stationuuid: 'fallback-1', name: 'Radio Record Main', url_resolved: 'https://radiorecord.hostingradio.ru/rr_main96.aacp', tags: 'dance', bitrate: 96 },
    { stationuuid: 'fallback-2', name: 'Record Deep', url_resolved: 'https://radiorecord.hostingradio.ru/deep96.aacp', tags: 'deep house', bitrate: 96 },
    { stationuuid: 'fallback-3', name: 'Record Synthwave', url_resolved: 'https://radiorecord.hostingradio.ru/synth96.aacp', tags: 'synthwave', bitrate: 96 },
    { stationuuid: 'fallback-4', name: 'Record Trancemission', url_resolved: 'https://radiorecord.hostingradio.ru/tm96.aacp', tags: 'trance', bitrate: 96 },
    { stationuuid: 'fallback-5', name: 'Record Pirate Station', url_resolved: 'https://radiorecord.hostingradio.ru/ps96.aacp', tags: 'drum and bass', bitrate: 96 }
];

// Модифицируем вызов selectCategory, чтобы при ошибке подставлялся резерв
var originalSelectCategory = selectCategory;
selectCategory = function(index) {
    var cat = CATEGORIES[index];
    if (cat.id === 'ru_top' || cat.id === 'pop' || cat.id === 'dance') {
        stationsContainer.innerHTML = '<div class="empty-msg">Загрузка...</div>';
        fetchFromAPI(cat.query)
            .then(function(data) { /* ... */ })
            .catch(function() {
                // Если API не ответил, показываем резервный список
                currentList = FALLBACK_STATIONS;
                renderGrid('Не удалось загрузить список. Показаны резервные станции.');
            });
    } else {
        originalSelectCategory(index);
    }
};
selectCategory(favorites.length > 0 ? 0 : 1);
