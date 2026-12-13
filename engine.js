class ObserverModal {
    constructor() {
        this.modal = document.getElementById('observer-modal');
        this.title = document.getElementById('modal-title');
        this.body = document.getElementById('modal-body');
        this.confirmBtn = document.getElementById('modal-confirm');
        this.cancelBtn = document.getElementById('modal-cancel');
    }

    show(title, message, isDanger = false) {
        return new Promise((resolve) => {
            this.title.innerText = title;
            this.body.innerText = message;
            this.modal.classList.remove('hidden');

            if (isDanger) {
                this.confirmBtn.className = 'danger-btn';
            } else {
                this.confirmBtn.className = 'secondary-btn';
                this.confirmBtn.style.background = 'var(--accent-color)';
                this.confirmBtn.style.color = 'var(--bg-color)';
            }

            const cleanup = (result) => {
                this.modal.classList.add('hidden');
                this.confirmBtn.onclick = null;
                this.cancelBtn.onclick = null;
                resolve(result);
            };

            this.confirmBtn.onclick = () => cleanup(true);
            this.cancelBtn.onclick = () => cleanup(false);
        });
    }
}

class ObservationGraph {
    constructor(containerId) {
        this.container = document.getElementById(containerId);
    }

    render(observedAtoms, allData, onSelect) {
        if (!this.container) return;
        this.container.innerHTML = '';
        const totalSquares = 140;

        // Automatically generate mapping for all 'atom_' episodes
        const episodes = Object.keys(allData)
            .filter(key => key.startsWith('atom_'))
            .sort((a, b) => this.getEpisodeNumber(a) - this.getEpisodeNumber(b));
        const episodeMap = {};
        episodes.forEach((id, index) => {
            // Evenly distribute episodes across the graph
            const pos = Math.floor((index + 1) * (totalSquares / (episodes.length + 1)));
            episodeMap[pos] = { id, title: allData[id].title };
        });

        for (let i = 0; i < totalSquares; i++) {
            const square = document.createElement('div');
            square.className = 'square';

            if (episodeMap[i]) {
                const ep = episodeMap[i];
                const count = observedAtoms.get(ep.id) || 0;
                const episodeLabel = `EP${String(this.getEpisodeNumber(ep.id)).padStart(2, '0')}`;

                if (count > 0) {
                    const level = Math.min(count, 4);
                    square.classList.add('is-episode', 'is-read');
                    square.classList.add(`level-${level}`);
                    square.title = `${episodeLabel} · ${ep.title} · ${count}회 관찰`;
                    if (count >= 3) square.style.boxShadow = 'var(--glow)';
                } else {
                    square.classList.add('is-episode', 'is-unread', 'level-0');
                    square.title = `${episodeLabel} · ${ep.title} · 미열람`;
                }

                square.onclick = (e) => {
                    e.stopPropagation();
                    if (onSelect) onSelect(ep.id);
                };

                if (onSelect) {
                    square.style.cursor = 'pointer';
                }
            } else {
                square.classList.add('level-0', 'is-background');
            }

            this.container.appendChild(square);
        }
    }

    getEpisodeNumber(id) {
        const match = id.match(/EP(\d+)/);
        return match ? Number(match[1]) : 0;
    }
}

class DiaryNarrativeEngine {
    constructor(data) {
        this.data = data;
        this.restoreReadingState();

        this.storyViewport = document.getElementById('story-viewport');
        this.narrativeContent = document.getElementById('narrative-content');
        this.diaryList = document.getElementById('diary-list');
        this.actionButtons = document.getElementById('action-buttons');
        this.observedCountLabel = document.getElementById('observed-count');
        this.observationStateLabel = document.getElementById('observation-state');

        this.continueBtn = document.getElementById('continue-btn');
        this.resetBtn = document.getElementById('reset-btn');
        this.graphBtn = document.getElementById('view-graph-btn');
        this.closeGraphBtn = document.getElementById('close-graph-btn');
        this.listBtn = document.getElementById('view-list-btn');
        this.graphOverlay = document.getElementById('graph-overlay');

        this.modal = new ObserverModal();
        this.graph = new ObservationGraph('github-graph-container');
        this.currentNodeId = null;

        this.init();
    }

    init() {
        this.updateHeader();
        this.storyViewport.addEventListener('scroll', () => this.trackPosition(), { passive: true });
        window.addEventListener('pagehide', () => this.flushPosition());
        window.addEventListener('pageshow', () => this.refreshReadingState());
        window.addEventListener('storage', event => {
            // Even if another tab already reopened a chapter, this view predates the reset.
            if (event.key === null || (event.key === 'logged_episodes_v2' && event.newValue === '[]')) {
                this.activeEpisode = null;
            }
            if (event.key === null || event.key === 'lumen_reading_v1' || event.key === 'logged_episodes_v2') {
                this.refreshReadingState();
            }
        });

        if (this.continueBtn) this.continueBtn.addEventListener('click', () => this.continueReading());
        if (this.resetBtn) this.resetBtn.addEventListener('click', () => this.confirmRestart());
        if (this.graphBtn) this.graphBtn.addEventListener('click', () => this.toggleGraph(true));
        if (this.closeGraphBtn) this.closeGraphBtn.addEventListener('click', () => this.toggleGraph(false));
        if (this.listBtn) this.listBtn.addEventListener('click', () => this.toggleDiaryList());

        this.graph.render(this.observedAtoms, this.data);

        // Show intro on first visit, or index if already progressing
        if (!this.getEpisodes().some(id => this.observedAtoms.has(id) || this.finished.has(id) || id === this.bookmark)) {
            this.loadNode('start');
        } else {
            this.showDiaryList();
        }
    }

    readRaw(key) {
        try {
            return localStorage.getItem(key);
        } catch {
            return null;
        }
    }

    restoreReadingState(progress = this.readRaw('lumen_reading_v1'), visits = this.readRaw('logged_episodes_v2')) {
        this.savedProgress = progress;
        this.savedVisits = visits;
        try {
            this.observedAtoms = new Map(JSON.parse(visits) || []);
        } catch {
            this.observedAtoms = new Map();
        }
        let state;
        try {
            state = JSON.parse(progress) || {};
        } catch {
            state = {};
        }
        this.finished = new Set(state.finished || []);
        this.positions = state.positions || {};
        this.bookmark = state.bookmark;
        this.lastFinished = state.lastFinished;
    }

    refreshReadingState() {
        const progress = this.readRaw('lumen_reading_v1');
        const visits = this.readRaw('logged_episodes_v2');
        if (progress === this.savedProgress && visits === this.savedVisits) return false;

        clearTimeout(this.saveTimer);
        this.saveTimer = null;
        this.restoreReadingState(progress, visits);
        if (!Object.hasOwn(this.positions, this.activeEpisode)) this.activeEpisode = null;
        this.updateHeader();
        if (!this.diaryList.classList.contains('hidden')) this.renderDiaryList();
        return true;
    }

    flushPosition() {
        // A pagehide or timer may run before another tab's storage event.
        if (this.saveTimer == null || this.refreshReadingState()) return;
        this.saveState();
    }

    saveState() {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
        try {
            const progress = JSON.stringify({
                finished: [...this.finished], positions: this.positions, bookmark: this.bookmark,
                lastFinished: this.lastFinished
            });
            const visits = JSON.stringify([...this.observedAtoms]);
            if (progress !== this.savedProgress) {
                localStorage.setItem('lumen_reading_v1', progress);
                this.savedProgress = progress;
            }
            if (visits !== this.savedVisits) {
                localStorage.setItem('logged_episodes_v2', visits);
                this.savedVisits = visits;
            }
        } catch {
            // Reading still works in memory if the browser blocks storage.
        }
    }

    trackPosition() {
        const id = this.currentNodeId;
        if (!id || id !== this.activeEpisode || this.narrativeContent.classList.contains('hidden')) return;
        const view = this.storyViewport;
        const range = view.scrollHeight - view.clientHeight;
        if (range <= 0 || !view.clientHeight) return;
        if (view.scrollTop > 0 && range - view.scrollTop <= 1) {
            this.finishEpisode(id);
            return;
        }
        if (id !== this.bookmark) return;
        this.positions[id] = Math.max(0, view.scrollTop / range);
        clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => this.flushPosition(), 180);
    }

    finishEpisode(id) {
        if (!id.startsWith('atom_')) return;
        this.refreshReadingState();
        // Finish the open view, even when a different tab owns the shared bookmark.
        if (id !== this.currentNodeId || id !== this.activeEpisode || !Object.hasOwn(this.positions, id)) return;
        this.activeEpisode = null;
        this.lastFinished = id;
        this.finished.add(id);
        delete this.positions[id];
        if (this.bookmark === id) this.bookmark = null;
        this.saveState();
        this.updateHeader();
    }

    readingState(id) {
        if (id === this.bookmark || id in this.positions) return this.finished.has(id) ? '다시 읽는 중' : '읽는 중';
        if (this.finished.has(id)) return '읽음';
        return this.observedAtoms.has(id) ? '열어 봄' : '미열람';
    }

    getEpisodes() {
        return Object.keys(this.data)
            .filter(id => id.startsWith('atom_'))
            .sort((a, b) => this.getEpisodeNumber(a) - this.getEpisodeNumber(b));
    }

    getEpisodeNumber(id) {
        const match = id.match(/EP(\d+)/);
        return match ? Number(match[1]) : 0;
    }

    getEpisodeLabel(id) {
        return `EP${String(this.getEpisodeNumber(id)).padStart(2, '0')}`;
    }

    getDisplayTitle(node) {
        return node.title.replace(/^제\d+화\.\s*/, '');
    }

    getReadCount() {
        return this.getEpisodes().filter(id => this.finished.has(id)).length;
    }

    getContinueTargetId() {
        const episodes = this.getEpisodes();
        if (episodes.includes(this.bookmark)) return this.bookmark;
        const next = episodes[episodes.indexOf(this.lastFinished) + 1];
        if (this.finished.has(this.lastFinished) && episodes.includes(this.lastFinished) && next && !this.finished.has(next)) return next;
        return episodes.find(id => id in this.positions)
            // Opening an episode is not evidence that it was finished.
            || episodes.find(id => !this.finished.has(id)) || episodes.at(-1) || 'start';
    }

    continueLabel(id) {
        const action = id in this.positions ? '이어 읽기' : this.finished.has(id) ? '다시 읽기' : '읽기';
        return `${this.getEpisodeLabel(id)} ${action}`;
    }

    continueReading() {
        const id = this.getContinueTargetId();
        if (id === this.currentNodeId && this.diaryList.classList.contains('hidden') && id === this.bookmark) {
            this.storyViewport.focus({ preventScroll: true });
            return;
        }
        this.loadNode(id);
    }

    updateHeader() {
        const episodes = this.getEpisodes();
        const total = episodes.length;
        const readCount = this.getReadCount();
        const nextId = this.getContinueTargetId();
        const nextLabel = nextId.startsWith('atom_') ? this.getEpisodeLabel(nextId) : 'START';

        if (this.observedCountLabel) {
            this.observedCountLabel.innerText = `MEMORIES: ${readCount}/${total}`;
        }

        if (this.observationStateLabel) {
            this.observationStateLabel.innerText = readCount >= total ? 'STATUS: COMPLETE' : `NEXT: ${nextLabel}`;
        }

        if (this.continueBtn) {
            this.continueBtn.innerText = this.continueLabel(nextId);
            this.continueBtn.setAttribute('aria-label', this.continueBtn.innerText);
        }
    }

    loadNode(nodeId) {
        const node = this.data[nodeId];
        if (!node) return;
        this.refreshReadingState();
        this.currentNodeId = nodeId;
        this.activeEpisode = nodeId.startsWith('atom_') ? nodeId : null;

        if (nodeId.startsWith('atom_')) {
            this.bookmark = nodeId;
            this.positions[nodeId] ??= 0;
            const currentCount = this.observedAtoms.get(nodeId) || 0;
            this.observedAtoms.set(nodeId, currentCount + 1);
            this.saveState();
            this.updateHeader();
        }

        this.renderNode(node);

        if (this.diaryList) this.diaryList.classList.add('hidden');
        if (this.narrativeContent) this.narrativeContent.classList.remove('hidden');
        if (this.storyViewport) {
            this.storyViewport.classList.remove('hidden');
            this.restorePosition(nodeId);
            this.storyViewport.focus({ preventScroll: true });
        }
    }

    restorePosition(id) {
        const view = this.storyViewport;
        const fraction = this.positions[id] || 0;
        view.scrollTop = fraction * Math.max(0, view.scrollHeight - view.clientHeight);
    }

    renderNode(node) {
        if (!this.narrativeContent) return;
        this.narrativeContent.classList.remove('fade-in');
        void this.narrativeContent.offsetWidth;
        this.narrativeContent.classList.add('fade-in');

        let html = `<h1>${node.title}</h1>`;

        const formattedContent = node.content
            .replace(/^## (.*$)\n*/gim, '<h2 class="scene-header">$1</h2>')
            .replace(/^### (.*$)\n*/gim, '<h3 class="scene-subheader">$1</h3>')
            .replace(/^- \*\*(.*)\*\*: (.*$)/gim, '<div class="list-item"><strong>$1</strong>: $2</div>')
            .replace(/\[(.*?)\]\n*/g, '<span class="system-msg">[$1]</span>');

        html += `<div class="content-body">${formattedContent}</div>`;
        html += `<div id="inline-actions" class="inline-actions"></div>`;

        this.narrativeContent.innerHTML = html;
        this.renderActions(node.id, node.actions);
    }

    renderActions(nodeId, actions) {
        const actionContainer = document.getElementById('inline-actions');
        if (!actionContainer) return;
        actionContainer.innerHTML = '';

        actions.forEach((action, index) => {
            const btn = document.createElement('button');
            btn.innerText = action.text;
            btn.className = 'primary-btn';
            if (index === 0) btn.style.boxShadow = 'var(--glow)';

            btn.onclick = () => {
                this.finishEpisode(nodeId);
                if (action.next === '@index') {
                    this.toggleDiaryList();
                } else if (action.next) {
                    this.loadNode(action.next);
                }
            };
            actionContainer.appendChild(btn);
        });
    }

    toggleDiaryList() {
        const isHidden = this.diaryList.classList.contains('hidden');
        if (isHidden) {
            this.showDiaryList();
        } else {
            this.hideDiaryList();
        }
    }

    showDiaryList() {
        this.beforeIndex = this.storyViewport.scrollTop;
        this.trackPosition();
        this.flushPosition();
        this.narrativeContent.classList.add('hidden');
        this.diaryList.classList.remove('hidden');
        this.renderDiaryList();
        this.diaryList.scrollTop = 0;
        this.storyViewport.scrollTop = 0;
        this.actionButtons.innerHTML = '';
    }

    hideDiaryList() {
        if (!this.currentNodeId) return this.continueReading();
        this.diaryList.classList.add('hidden');
        this.narrativeContent.classList.remove('hidden');
        this.storyViewport.focus({ preventScroll: true });
        this.storyViewport.scrollTop = this.beforeIndex || 0;
    }

    renderDiaryList() {
        if (!this.diaryList) return;
        this.diaryList.innerHTML = '';

        const episodes = this.getEpisodes();
        const readCount = this.getReadCount();
        const total = episodes.length;
        const nextId = this.getContinueTargetId();

        const indexPanel = document.createElement('section');
        indexPanel.className = 'memory-index';

        const header = document.createElement('div');
        header.className = 'memory-index-header';

        const eyebrow = document.createElement('div');
        eyebrow.className = 'memory-index-eyebrow';
        eyebrow.innerText = 'LUMEN ARCHIVE';

        const title = document.createElement('h2');
        title.innerText = '루멘의 기억 《잠금해제 실패》';

        const summary = document.createElement('p');
        summary.innerText = `총 ${total}화 중 ${readCount}화 읽음 · 별의 번호나 제목을 눌러 읽으세요.`;

        const progress = document.createElement('div');
        progress.className = 'memory-progress';
        progress.setAttribute('aria-label', `끝까지 읽은 기억 ${readCount}개, 전체 ${total}개`);

        const progressFill = document.createElement('div');
        progressFill.className = 'memory-progress-fill';
        progressFill.style.width = total > 0 ? `${(readCount / total) * 100}%` : '0%';
        progress.appendChild(progressFill);

        const continueBtn = document.createElement('button');
        continueBtn.className = 'primary-btn memory-index-continue';
        continueBtn.innerText = this.continueLabel(nextId);
        continueBtn.onclick = () => this.continueReading();

        header.appendChild(eyebrow);
        header.appendChild(title);
        header.appendChild(summary);
        header.appendChild(progress);
        header.appendChild(continueBtn);

        indexPanel.appendChild(header);
        let grid, stars;
        episodes.forEach((id, index) => {
            if (index % 12 === 0) {
                stars = document.createElement('nav');
                stars.className = 'memory-stars';
                stars.setAttribute('aria-label', `별자리 목차 ${index + 1}~${Math.min(total, index + 12)}화`);
                grid = document.createElement('div');
                grid.className = 'memory-index-grid';
                indexPanel.append(stars, grid);
            }
            const node = this.data[id];
            const isRead = this.finished.has(id);
            const isNext = id === nextId && (readCount < total || id === this.bookmark);
            const status = this.readingState(id);
            const star = document.createElement('button');
            star.className = 'memory-star';
            star.textContent = String(this.getEpisodeNumber(id)).padStart(2, '0');
            star.title = `${node.title} · ${status}`;
            star.setAttribute('aria-label', star.title);
            if (isRead) star.classList.add('is-read');
            if (isNext) star.setAttribute('aria-current', 'step');
            star.onclick = () => this.loadNode(id);
            stars.appendChild(star);

            const item = document.createElement('button');
            item.className = 'memory-index-item';
            if (isRead) item.classList.add('is-read');
            if (isNext) item.classList.add('is-next');
            item.title = `${this.getEpisodeLabel(id)} · ${node.title}`;

            const number = document.createElement('span');
            number.className = 'memory-index-number';
            number.innerText = this.getEpisodeLabel(id);

            const text = document.createElement('span');
            text.className = 'memory-index-title';
            text.innerText = this.getDisplayTitle(node);

            const state = document.createElement('span');
            state.className = 'memory-index-state';
            state.innerText = status;

            item.appendChild(number);
            item.appendChild(text);
            item.appendChild(state);
            item.onclick = () => {
                this.loadNode(id);
            };
            grid.appendChild(item);
        });

        this.diaryList.appendChild(indexPanel);
    }

    toggleGraph(show) {
        if (show) {
            this.graphOverlay.classList.remove('hidden');
            this.graph.render(this.observedAtoms, this.data, (nodeId) => {
                this.toggleGraph(false);
                this.loadNode(nodeId);
            });
        } else {
            this.graphOverlay.classList.add('hidden');
        }
    }

    async confirmRestart() {
        const confirmed = await this.modal.show(
            "INITIALIZE MEMORIES",
            "모든 관측 기록을 초기화하시겠습니까?",
            true
        );

        if (confirmed) {
            this.refreshReadingState();
            this.observedAtoms.clear();
            this.finished.clear();
            this.positions = {};
            this.bookmark = null;
            this.lastFinished = null;
            this.saveState();
            location.reload();
        }
    }
}

window.addEventListener('load', () => {
    new DiaryNarrativeEngine(STORY_DATA);
});
