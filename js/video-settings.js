/**
 * Video settings: stored per device in localStorage and edited in the #video-menu panel.
 * Defaults match the original look of the game.
 */
const STORAGE_KEY = 'titanic-video';
const DEFAULTS = { fps: 60, blur: true, shadows: 'high' };
const OPTIONS = { fps: [60, 30], blur: [true, false], shadows: ['high', 'low'] };

export const videoSettings = { ...DEFAULTS };

function load() {
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
        Object.keys(OPTIONS).forEach(key => {
            if (OPTIONS[key].includes(saved[key])) videoSettings[key] = saved[key];
        });
    } catch {
        // Storage is blocked or damaged: keep the defaults
    }
}

function save() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(videoSettings));
    } catch {
        // Private mode: the choice lasts until reload
    }
}

/**
 * Loads saved settings, wires the menu and applies the current values.
 * @param {Function} apply - called with the settings now and after every change.
 */
export function initVideoMenu(apply) {
    load();
    const menu = document.getElementById('video-menu');
    const buttons = menu ? [...menu.querySelectorAll('[data-setting]')] : [];
    const refresh = () => {
        buttons.forEach(b => b.classList.toggle('active', String(videoSettings[b.dataset.setting]) === b.dataset.value));
        apply(videoSettings);
    };

    buttons.forEach(button => button.addEventListener('click', () => {
        const { setting, value } = button.dataset;
        videoSettings[setting] = OPTIONS[setting].find(option => String(option) === value);
        save();
        refresh();
        button.blur(); // keep Space/Enter from repeating the click during play
    }));
    document.getElementById('btn-video')?.addEventListener('click', e => {
        menu.classList.toggle('hidden');
        e.currentTarget.blur();
    });
    document.getElementById('close-video')?.addEventListener('click', () => menu.classList.add('hidden'));

    refresh();
}
