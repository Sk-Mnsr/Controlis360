import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import api from '../api/client';
import { ENCHERES_CATEGORIES, ENCHERES_REGIONS } from '../config/encheres-sn';
import { MOCK_AUCTIONS, auctionImage } from '../config/encheres-mock-data';

const STORAGE_KEY = 'encheresn_admin_v4';

function cloneCategories(source) {
    return source.map((cat) => ({
        id: cat.id,
        label: cat.label,
        icon: cat.icon || '📦',
        active: cat.active !== false,
        sort_order: cat.sort_order ?? 0,
        columns: (cat.columns || []).map((col) => ({
            title: col.title,
            links: [...(col.links || [])],
        })),
        subcategories: [...(cat.subcategories || [])],
    }));
}

function cloneAuctions(source) {
    return source.map((item) => ({
        ...item,
        bids: Array.isArray(item.bids) ? item.bids.map((b) => ({ ...b })) : [],
        images: Array.isArray(item.images) ? [...item.images] : (item.image ? [item.image] : []),
        videos: Array.isArray(item.videos) ? [...item.videos] : [],
        committee: Array.isArray(item.committee) ? item.committee.map((member) => ({ ...member })) : [],
        committee_ids: Array.isArray(item.committee_ids) ? [...item.committee_ids] : [],
        published: item.published !== false,
        admin_status: item.admin_status || (item.status === 'pending' ? 'draft' : 'published'),
    }));
}

function loadState() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) {
            return null;
        }
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

function isInlineMedia(value) {
    return String(value || '').startsWith('data:');
}

function slimMediaList(values) {
    return (Array.isArray(values) ? values : [])
        .map((value) => String(value || ''))
        .filter((value) => value && !isInlineMedia(value));
}

function slimAuctionForStorage(item) {
    const images = slimMediaList(item.images?.length ? item.images : [item.image]);
    const image = isInlineMedia(item.image) ? (images[0] || '') : String(item.image || images[0] || '');

    return {
        ...item,
        image,
        images,
        videos: slimMediaList(item.videos),
    };
}

function persistState(state) {
    const payload = {
        categories: state.categories,
        auctions: (state.auctions || []).map(slimAuctionForStorage),
        regions: state.regions,
        deletedAuctionIds: state.deletedAuctionIds || [],
    };

    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
        try {
            localStorage.removeItem(STORAGE_KEY);
            localStorage.setItem(STORAGE_KEY, JSON.stringify({
                ...payload,
                auctions: payload.auctions.map((item) => ({
                    ...item,
                    image: '',
                    images: [],
                    videos: [],
                })),
            }));
        } catch {
            // Le catalogue reste en mémoire si le navigateur refuse le stockage.
        }
    }
}

export const useEncheresAdminStore = defineStore('encheresAdmin', () => {
    const saved = loadState();
    const hasSavedCatalog = Boolean(saved && (Array.isArray(saved.auctions) || Array.isArray(saved.categories)));

    const categories = ref(cloneCategories(
        hasSavedCatalog && Array.isArray(saved.categories) ? saved.categories : ENCHERES_CATEGORIES,
    ));
    const auctions = ref(cloneAuctions(
        hasSavedCatalog && Array.isArray(saved.auctions) ? saved.auctions : MOCK_AUCTIONS,
    ));
    const regions = ref(Array.isArray(saved?.regions) && saved.regions.length ? [...saved.regions] : [...ENCHERES_REGIONS]);
    const deletedAuctionIds = ref(Array.isArray(saved?.deletedAuctionIds) ? saved.deletedAuctionIds.map(String) : []);

    if (deletedAuctionIds.value.length) {
        const removed = new Set(deletedAuctionIds.value);
        auctions.value = auctions.value.filter((item) => !removed.has(String(item.id)));
    }

    const activeCategories = computed(() =>
        categories.value
            .filter((cat) => cat.active !== false)
            .slice()
            .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    );

    const publishedAuctions = computed(() =>
        auctions.value.filter((item) => item.published !== false && item.admin_status !== 'draft'),
    );

    const stats = computed(() => {
        const now = Date.now();
        const live = auctions.value.filter((a) => new Date(a.ends_at).getTime() > now && a.admin_status === 'published');
        const ended = auctions.value.filter((a) => new Date(a.ends_at).getTime() <= now);
        const drafts = auctions.value.filter((a) => a.admin_status === 'draft');
        const totalVolume = auctions.value.reduce((sum, a) => sum + (Number(a.current_price) || 0), 0);

        return {
            auctions_total: auctions.value.length,
            auctions_live: live.length,
            auctions_ended: ended.length,
            auctions_draft: drafts.length,
            categories_total: categories.value.length,
            volume_total: totalVolume,
        };
    });

    function catalogSnapshot() {
        return {
            categories: categories.value,
            auctions: auctions.value,
            regions: regions.value,
            deletedAuctionIds: deletedAuctionIds.value,
        };
    }

    function save() {
        persistState(catalogSnapshot());
        ensureSynced();
    }

    let syncPromise = null;
    let syncQueued = false;

    function ensureSynced() {
        if (typeof localStorage === 'undefined' || !localStorage.getItem('userToken')) {
            return Promise.resolve(null);
        }

        if (syncPromise) {
            syncQueued = true;
            return syncPromise.then(() => {
                if (!syncQueued) {
                    return null;
                }
                syncQueued = false;
                return ensureSynced();
            });
        }

        const payload = {
            auctions: auctions.value,
            deleted: [...deletedAuctionIds.value],
        };

        syncPromise = api.post('/vente-encheres/auctions/sync', payload)
            .then((response) => response)
            .catch((error) => ({ error }))
            .finally(() => {
                syncPromise = null;
            });

        return syncPromise;
    }

    function replaceAuctions(incoming) {
        if (!Array.isArray(incoming)) {
            return;
        }

        const removed = new Set(deletedAuctionIds.value.map(String));
        auctions.value = cloneAuctions(incoming.filter((item) => {
            const id = String(item?.id ?? '');
            return id && !removed.has(id);
        }));
        persistState(catalogSnapshot());
    }

    async function loadAdminCatalog() {
        const { data } = await api.get('/vente-encheres/depots');
        replaceAuctions(Array.isArray(data?.data) ? data.data : []);
    }

    async function saveAuctionOnServer(auction) {
        const { data } = await api.post('/vente-encheres/depots', { auction });
        const saved = data?.data ?? auction;
        const index = auctions.value.findIndex((item) => String(item.id) === String(saved.id ?? auction.id));
        if (index >= 0 && saved && typeof saved === 'object') {
            auctions.value[index] = {
                ...auctions.value[index],
                ...saved,
            };
            persistState(catalogSnapshot());
        }
        return saved;
    }

    function mergePublished(incoming) {
        if (!Array.isArray(incoming) || !incoming.length) {
            return;
        }

        const removed = new Set(deletedAuctionIds.value.map(String));
        const byId = new Map(auctions.value.map((item) => [String(item.id), item]));
        incoming.forEach((item) => {
            const id = String(item?.id ?? '');
            if (!id || removed.has(id)) {
                return;
            }
            byId.set(id, item);
        });
        auctions.value = [...byId.values()];
        persistState(catalogSnapshot());
    }

    function upsertCategory(payload) {
        const id = payload.id || slugify(payload.label);
        const index = categories.value.findIndex((cat) => cat.id === id);
        const next = {
            id,
            label: payload.label?.trim() || 'Sans nom',
            icon: payload.icon || '📦',
            active: payload.active !== false,
            sort_order: Number(payload.sort_order) || 0,
            columns: payload.columns?.length
                ? payload.columns
                : [{ title: 'Sous-catégories', links: [...(payload.subcategories || [])] }],
            subcategories: [...(payload.subcategories || [])],
        };

        if (index >= 0) {
            categories.value[index] = next;
        } else {
            categories.value.push(next);
        }
        save();
        return next;
    }

    function deleteCategory(id) {
        categories.value = categories.value.filter((cat) => cat.id !== id);
        save();
    }

    function createAuction(payload) {
        const id = payload.id || `A-${Date.now()}`;
        const lot = payload.lot || `LOT #${id}`;
        const category = categories.value.find((cat) => cat.id === payload.category_id);
        const auction = {
            id: String(id),
            lot,
            title: payload.title,
            category_id: payload.category_id,
            category_label: category?.label || payload.category_label || 'Divers',
            subcategory: payload.subcategory || '',
            location: payload.location || payload.address || '',
            region: payload.region || '',
            city: payload.city || '',
            starting_price: Number(payload.starting_price) || 0,
            current_price: Number(payload.starting_price) || 0,
            reserve_price: Number(payload.reserve_price) || null,
            min_increment: Number(payload.min_increment) || 100000,
            bid_count: 0,
            status: payload.publish_now ? 'live' : 'pending',
            admin_status: payload.publish_now ? 'published' : 'draft',
            published: Boolean(payload.publish_now),
            ends_at: payload.ends_at ? new Date(payload.ends_at).toISOString() : new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
            starts_at: payload.starts_at ? new Date(payload.starts_at).toISOString() : new Date().toISOString(),
            image: payload.image || auctionImage(`lot-${id}`),
            images: payload.images?.length
                ? payload.images
                : [payload.image || auctionImage(`lot-${id}`)],
            videos: Array.isArray(payload.videos)
                ? payload.videos.map((item) => String(item || '').trim()).filter(Boolean)
                : [],
            committee_ids: Array.isArray(payload.committee_ids) ? payload.committee_ids.map((id) => Number(id)) : [],
            committee: Array.isArray(payload.committee) ? payload.committee.map((member) => ({ ...member })) : [],
            seller_type: payload.seller_type || 'Admin',
            condition: payload.condition || '',
            year: payload.year || null,
            brand: payload.brand || '',
            model: payload.model || '',
            description: payload.description || '',
            address: payload.address || '',
            bids: [],
            updated_at: new Date().toISOString(),
        };

        auctions.value.unshift(auction);
        save();
        return auction;
    }

    function updateAuction(id, patch) {
        const index = auctions.value.findIndex((item) => String(item.id) === String(id));
        if (index < 0) {
            return null;
        }

        const current = auctions.value[index];
        const category = categories.value.find((cat) => cat.id === (patch.category_id ?? current.category_id));
        const next = {
            ...current,
            ...patch,
            category_label: category?.label || patch.category_label || current.category_label,
            updated_at: new Date().toISOString(),
        };

        if (patch.publish_now) {
            next.admin_status = 'published';
            next.published = true;
            next.status = 'live';
        }

        auctions.value[index] = next;
        save();
        return next;
    }

    async function publishAuction(id) {
        const updated = updateAuction(id, { publish_now: true, admin_status: 'published', published: true, status: 'live' });
        if (!updated) {
            return null;
        }
        await saveAuctionOnServer(updated);
        return updated;
    }

    async function unpublishAuction(id) {
        const updated = updateAuction(id, { admin_status: 'draft', published: false, status: 'pending', publish_now: false });
        if (!updated) {
            return null;
        }
        await saveAuctionOnServer(updated);
        return updated;
    }

    async function deleteAuction(id) {
        const auctionId = String(id);
        if (typeof localStorage === 'undefined' || !localStorage.getItem('userToken')) {
            throw new Error('Connexion requise pour supprimer un bien.');
        }

        await api.delete(`/vente-encheres/auctions/${auctionId}`);

        if (!deletedAuctionIds.value.includes(auctionId)) {
            deletedAuctionIds.value = [...deletedAuctionIds.value, auctionId];
        }
        auctions.value = auctions.value.filter((item) => String(item.id) !== auctionId);
        persistState(catalogSnapshot());

        try {
            await loadAdminCatalog();
        } catch {
            // La suppression serveur est déjà faite ; la liste locale est à jour.
        }
    }

    function getAuctionById(id) {
        return auctions.value.find((item) => String(item.id) === String(id)) ?? null;
    }

    function listPublicAuctions(params = {}) {
        let result = [...publishedAuctions.value];
        const q = String(params.q ?? params.search ?? '').trim().toLowerCase();

        if (q) {
            result = result.filter((item) => (
                item.title?.toLowerCase().includes(q)
                || item.lot?.toLowerCase().includes(q)
                || item.location?.toLowerCase().includes(q)
                || item.brand?.toLowerCase().includes(q)
                || item.model?.toLowerCase().includes(q)
                || item.category_label?.toLowerCase().includes(q)
            ));
        }

        if (params.category_id) {
            result = result.filter((item) => item.category_id === params.category_id);
        }

        if (params.region) {
            result = result.filter((item) => item.region === params.region);
        }

        if (params.min_price) {
            result = result.filter((item) => item.current_price >= Number(params.min_price));
        }

        if (params.max_price) {
            result = result.filter((item) => item.current_price <= Number(params.max_price));
        }

        return result;
    }

    function resetToDefaults() {
        categories.value = cloneCategories(ENCHERES_CATEGORIES);
        auctions.value = cloneAuctions(MOCK_AUCTIONS);
        regions.value = [...ENCHERES_REGIONS];
        deletedAuctionIds.value = [];
        save();
    }

    return {
        categories,
        auctions,
        regions,
        activeCategories,
        publishedAuctions,
        stats,
        upsertCategory,
        deleteCategory,
        createAuction,
        updateAuction,
        publishAuction,
        unpublishAuction,
        deleteAuction,
        getAuctionById,
        listPublicAuctions,
        mergePublished,
        replaceAuctions,
        loadAdminCatalog,
        saveAuctionOnServer,
        ensureSynced,
        resetToDefaults,
        save,
    };
});

function slugify(value) {
    return String(value || 'categorie')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '')
        || `cat-${Date.now()}`;
}
