(function () {
  "use strict";

  const ASSET_VER = "20261222p3";

  const DATA = {
    owner: { name: "Qzl" },
    stats: null,
    albums: [],
    photos: [],
    artworks: [],
    art_insert_after: Object.create(null),
    photo_notes: Object.create(null),
    photo_note_ref: Object.create(null),
    landmarks: [],
    supplemental: Object.create(null),
    sketch_maps: Object.create(null),
    specimens: Object.create(null),
    specimen_insert_after: Object.create(null),
  };

  const PHOTO_BY_ID = Object.create(null);
  const ART_BY_ID = Object.create(null);
  const ALBUM_BY_SLUG = Object.create(null);
  const LANDMARK_BY_ID = Object.create(null);
  let CHROMA = window.CHROMATIC_INDEX || Object.create(null);

  const RETRY_DELAYS = [400, 1000, 2200];
  const JSON_CACHE = new Map();
  const SCRIPT_PROMISES = new Map();
  const LOADED_CSS = new Set();
  const LOADED_ALBUMS = new Set();
  const ALBUM_PROMISES = new Map();
  let manifestPromise = null;
  let globeBundlePromise = null;
  let miniGlobeDepsPromise = null;
  let leafletPromise = null;
  let landmarksPromise = null;
  let chromaIndexPromise = null;
  let chromaDataPromise = null;
  let chromaticPhotosLoaded = false;

  function withRetryQuery(url, attempt) {
    if (!attempt) return url;
    const sep = url.indexOf("?") > -1 ? "&" : "?";
    return `${url}${sep}r=${attempt}`;
  }

  function fetchJsonWithRetry(url, retries = 3) {
    if (JSON_CACHE.has(url)) return JSON_CACHE.get(url);
    const run = (attempt) =>
      fetch(withRetryQuery(url, attempt), { credentials: "same-origin" })
        .then(res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .catch(err => {
          if (attempt >= retries) {
            JSON_CACHE.delete(url);
            throw err;
          }
          const wait = RETRY_DELAYS[attempt] || 2200;
          return new Promise(r => setTimeout(r, wait)).then(() => run(attempt + 1));
        });
    const p = run(0);
    JSON_CACHE.set(url, p);
    return p;
  }

  function loadScriptWithRetry(src, checkFn, retries = 3) {
    if (checkFn && checkFn()) return Promise.resolve();
    if (SCRIPT_PROMISES.has(src)) return SCRIPT_PROMISES.get(src);

    const run = (attempt) =>
      new Promise((resolve, reject) => {
        if (checkFn && checkFn()) {
          resolve();
          return;
        }
        const s = document.createElement("script");
        s.src = withRetryQuery(src, attempt);
        s.async = false;
        s.onload = () => {
          if (checkFn && !checkFn()) {
            s.remove();
            reject(new Error(`Script global check failed: ${src}`));
            return;
          }
          resolve();
        };
        s.onerror = () => {
          s.remove();
          reject(new Error(`Script load failed: ${src}`));
        };
        document.head.appendChild(s);
      }).catch(err => {
        if (attempt >= retries) {
          SCRIPT_PROMISES.delete(src);
          throw err;
        }
        const wait = RETRY_DELAYS[attempt] || 2200;
        return new Promise(r => setTimeout(r, wait)).then(() => run(attempt + 1));
      });

    const p = run(0);
    SCRIPT_PROMISES.set(src, p);
    return p;
  }

  function loadCssOnce(href) {
    if (LOADED_CSS.has(href)) return;
    LOADED_CSS.add(href);
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    document.head.appendChild(link);
  }

  function upsertPhoto(p, fullRecord) {
    if (!p || !p.id) return;
    const prev = PHOTO_BY_ID[p.id];
    if (prev) {
      if (fullRecord) {
        Object.assign(prev, p);
        prev._full = true;
      }
      return;
    }
    if (fullRecord) p._full = true;
    PHOTO_BY_ID[p.id] = p;
    DATA.photos.push(p);
  }

  function mergeAlbumPayload(slug, payload) {
    if (!payload) return;
    const alb = ALBUM_BY_SLUG[slug];
    if (alb && payload.dossier) {
      alb.dossier = payload.dossier;
    }
    if (Array.isArray(payload.photos)) {
      payload.photos.forEach(p => upsertPhoto(p, true));
    }
    if (Array.isArray(payload.artworks)) {
      payload.artworks.forEach(a => {
        if (!a || !a.id || ART_BY_ID[a.id]) return;
        ART_BY_ID[a.id] = a;
        DATA.artworks.push(a);
      });
    }
    if (payload.photo_notes) {
      Object.assign(DATA.photo_notes, payload.photo_notes);
    }
    if (payload.photo_note_ref) {
      Object.assign(DATA.photo_note_ref, payload.photo_note_ref);
    }
    if (payload.supplemental) {
      Object.assign(DATA.supplemental, payload.supplemental);
    }
    if (payload.sketch_map) {
      DATA.sketch_maps[slug] = payload.sketch_map;
    }
    if (payload.specimens) {
      Object.assign(DATA.specimens, payload.specimens);
    }
    LOADED_ALBUMS.add(slug);
  }

  function isAlbumLoaded(slug) {
    const alb = ALBUM_BY_SLUG[slug];
    if (!alb) return false;
    if (alb.status === "upcoming") return true;
    if (LOADED_ALBUMS.has(slug)) return true;
    return false;
  }

  function ensureManifestLoaded() {
    if (manifestPromise) return manifestPromise;
    if (window.PORTFOLIO_DATA && Array.isArray(window.PORTFOLIO_DATA.albums)) {
      // Legacy fallback if monochrome bundle ever present
      const legacy = window.PORTFOLIO_DATA;
      DATA.owner = legacy.owner || DATA.owner;
      DATA.albums = legacy.albums || [];
      DATA.albums.forEach(a => { ALBUM_BY_SLUG[a.slug] = a; LOADED_ALBUMS.add(a.slug); });
      (legacy.photos || []).forEach(p => upsertPhoto(p, true));
      (legacy.artworks || []).forEach(a => { ART_BY_ID[a.id] = a; DATA.artworks.push(a); });
      Object.assign(DATA.art_insert_after, legacy.art_insert_after || {});
      Object.assign(DATA.photo_notes, legacy.photo_notes || {});
      Object.assign(DATA.photo_note_ref, legacy.photo_note_ref || {});
      Object.assign(DATA.supplemental, legacy.supplemental || {});
      Object.assign(DATA.sketch_maps, legacy.sketch_maps || {});
      Object.assign(DATA.specimens, legacy.specimens || {});
      Object.assign(DATA.specimen_insert_after, legacy.specimen_insert_after || {});
      (legacy.landmarks || []).forEach(l => { LANDMARK_BY_ID[l.id] = l; DATA.landmarks.push(l); });
      manifestPromise = Promise.resolve(DATA);
      return manifestPromise;
    }
    manifestPromise = fetchJsonWithRetry(`data/manifest.json?v=${ASSET_VER}`, 3).then(m => {
      DATA.owner = m.owner || DATA.owner;
      DATA.stats = m.stats || null;
      DATA.albums = m.albums || [];
      DATA.albums.forEach(a => { ALBUM_BY_SLUG[a.slug] = a; });
      Object.assign(DATA.art_insert_after, m.art_insert_after || {});
      Object.assign(DATA.specimen_insert_after, m.specimen_insert_after || {});
      return DATA;
    }).catch(err => {
      manifestPromise = null;
      throw err;
    });
    return manifestPromise;
  }

  function ensureAlbumLoaded(slug) {
    if (!slug) return Promise.resolve();
    if (LOADED_ALBUMS.has(slug)) return Promise.resolve();
    const alb = ALBUM_BY_SLUG[slug];
    if (alb && alb.status === "upcoming") {
      LOADED_ALBUMS.add(slug);
      return Promise.resolve();
    }
    if (ALBUM_PROMISES.has(slug)) return ALBUM_PROMISES.get(slug);

    const p = fetchJsonWithRetry(`data/albums/${encodeURIComponent(slug)}.json?v=${ASSET_VER}`, 3)
      .then(payload => {
        if (payload && payload.is_collection && Array.isArray(payload.member_slugs)) {
          if (alb && payload.dossier) alb.dossier = payload.dossier;
          return Promise.all(payload.member_slugs.map(ms => ensureAlbumLoaded(ms))).then(() => {
            LOADED_ALBUMS.add(slug);
          });
        }
        mergeAlbumPayload(slug, payload);
      })
      .catch(err => {
        ALBUM_PROMISES.delete(slug);
        throw err;
      });
    ALBUM_PROMISES.set(slug, p);
    return p;
  }

  function ensureMiniGlobeDeps() {
    if (window.d3 && window.d3.extent && window.d3.geoContains && window.topojson && window.WORLD_LAND_TOPO) {
      return Promise.resolve();
    }
    if (miniGlobeDepsPromise) return miniGlobeDepsPromise;
    const d3Seq = loadScriptWithRetry("assets/vendor/d3-array.min.js", () => !!(window.d3 && window.d3.extent))
      .then(() => loadScriptWithRetry("assets/vendor/d3-geo.min.js", () => !!(window.d3 && window.d3.geoContains)));
    miniGlobeDepsPromise = Promise.all([
      d3Seq,
      loadScriptWithRetry("assets/vendor/topojson-client.min.js", () => !!window.topojson),
      loadScriptWithRetry("assets/vendor/land-110m.js", () => !!window.WORLD_LAND_TOPO),
    ]).catch(err => {
      miniGlobeDepsPromise = null;
      throw err;
    });
    return miniGlobeDepsPromise;
  }

  function ensureGlobeBundleLoaded() {
    if (
      typeof window.Globe === "function" &&
      window.topojson &&
      window.WORLD_LAND_TOPO &&
      window.WORLD_COUNTRIES_TOPO &&
      window.CHINA_PROVINCES_GEO
    ) {
      return Promise.resolve();
    }
    if (globeBundlePromise) return globeBundlePromise;
    globeBundlePromise = Promise.all([
      ensureMiniGlobeDeps(),
      loadScriptWithRetry("assets/vendor/countries-110m.js", () => !!window.WORLD_COUNTRIES_TOPO),
      loadScriptWithRetry("assets/vendor/china-provinces.js", () => !!window.CHINA_PROVINCES_GEO),
      loadScriptWithRetry("assets/vendor/globe.gl.min.js", () => typeof window.Globe === "function"),
    ]).catch(err => {
      globeBundlePromise = null;
      throw err;
    });
    return globeBundlePromise;
  }

  function ensureLeafletLoaded() {
    loadCssOnce("assets/vendor/leaflet.css");
    if (window.L) return Promise.resolve();
    if (leafletPromise) return leafletPromise;
    leafletPromise = loadScriptWithRetry("assets/vendor/leaflet.js", () => !!window.L).catch(err => {
      leafletPromise = null;
      throw err;
    });
    return leafletPromise;
  }

  function ensureLandmarksLoaded() {
    if (DATA.landmarks.length > 0) return Promise.resolve();
    if (landmarksPromise) return landmarksPromise;
    landmarksPromise = fetchJsonWithRetry(`data/landmarks.json?v=${ASSET_VER}`, 3)
      .then(arr => {
        if (Array.isArray(arr) && !DATA.landmarks.length) {
          arr.forEach(l => {
            LANDMARK_BY_ID[l.id] = l;
            DATA.landmarks.push(l);
          });
        }
      })
      .catch(err => {
        landmarksPromise = null;
        throw err;
      });
    return landmarksPromise;
  }

  function ensureChromaticIndexLoaded() {
    if (window.CHROMATIC_INDEX) {
      CHROMA = window.CHROMATIC_INDEX;
      return Promise.resolve();
    }
    if (chromaIndexPromise) return chromaIndexPromise;
    chromaIndexPromise = loadScriptWithRetry(
      `assets/chromatic_index.js?v=${ASSET_VER}`,
      () => !!window.CHROMATIC_INDEX
    ).then(() => {
      CHROMA = window.CHROMATIC_INDEX || Object.create(null);
    }).catch(err => {
      chromaIndexPromise = null;
      throw err;
    });
    return chromaIndexPromise;
  }

  function ensureChromaticDataLoaded() {
    if (chromaticPhotosLoaded && window.CHROMATIC_INDEX) {
      CHROMA = window.CHROMATIC_INDEX;
      return Promise.resolve();
    }
    if (chromaDataPromise) return chromaDataPromise;
    chromaDataPromise = Promise.all([
      ensureChromaticIndexLoaded(),
      fetchJsonWithRetry(`data/chromatic_photos.json?v=${ASSET_VER}`, 3).then(list => {
        if (Array.isArray(list)) {
          list.forEach(p => upsertPhoto(p, false));
          chromaticPhotosLoaded = true;
        }
      }),
    ]).catch(err => {
      chromaDataPromise = null;
      throw err;
    });
    return chromaDataPromise;
  }

  // Register root Service Worker even when landing directly on /photos/
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "127.0.0.1" || location.hostname === "localhost")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    }, { once: true });
  }

  const state = {
    route: { view: "globe", slug: null },
    globeStyle: "atlas",      // 'atlas' | 'minimal' | 'relief' | 'night'
    albumMode: "masonry",     // 'masonry' (default) | 'editorial' | 'map'
    mediumFilter: "all",      // 'all' | 'photo' | 'art'
    basemap: "streets",       // 'streets' | 'light' | 'dark' | 'satellite'
    theme: "light",           // 'light' | 'darkroom'
    journalStyle: "paper",    // 'paper' | 'vivid' | 'satellite'
    journalOpen: true,
    activeSpotId: null,
    spotFilterId: null,
    lbItems: [],
    lbIndex: 0,
    drawerPhotoId: null,
    mobileSelectedSlug: null,
    aboutOssCat: "all",
    chromaticTag: "vermilion",
    chromaticRegion: "all",
    chromaticLimit: 72,
  };

  // Resilient auto-retry for image bursts (400 / 1000 / 2200ms exponential backoff)
  window.__retryImg = function (img, fallbackSrc) {
    if (!img || img.dataset.retrying === "1") return;
    const tries = Number(img.dataset.retries || "0");
    if (tries >= 3) return;
    img.dataset.retries = String(tries + 1);
    img.dataset.retrying = "1";
    const baseSrc = img.dataset.origSrc || (img.getAttribute("src") || "").split("?")[0];
    if (!img.dataset.origSrc && baseSrc) img.dataset.origSrc = baseSrc;
    const nextSrc = (tries === 1 && fallbackSrc) ? fallbackSrc : baseSrc;
    setTimeout(() => {
      img.dataset.retrying = "0";
      img.src = withRetryQuery(nextSrc, tries + 1);
    }, RETRY_DELAYS[tries] || 2200);
  };

  let heroGlobe = null;
  let heroGlobeReady = false;
  let heroLandFeatures = null;
  let heroCountryFeatures = null;
  let hoverLeaveTimer = null;
  let currentHoverAlbum = null;
  let activeGlobePolygonKey = null;
  // Visited European countries only (France metropolitan only, Spain, Portugal, Germany, Romania)
  // China is rendered via 34 official provincial polygons (with Taiwan as a Chinese province; only visited provinces highlighted!)
  const VISITED_EUROPE_IDS = new Set(["250", "724", "620", "276", "642"]);
  const EUROPE_COUNTRY_META = {
    "250": { cn: "法国", en: "France", slugs: ["paris"] },
    "724": { cn: "西班牙", en: "Spain", slugs: ["seville"] },
    "620": { cn: "葡萄牙", en: "Portugal", slugs: ["porto", "airshow"] },
    "276": { cn: "德国", en: "Germany", slugs: ["munich"] },
    "642": { cn: "罗马尼亚", en: "Romania", slugs: ["romania"] }
  };
  const CHINA_PROV_TO_SLUGS = {
    "110000": ["beijing"],
    "140000": ["shanxi"],
    "220000": ["changchun", "yanbian"],
    "230000": ["fuyuan", "mohe"],
    "310000": ["shanghai"],
    "330000": ["ningbo"],
    "410000": ["luoyang"],
    "420000": ["wuhan"],
    "620000": ["longxi"]
  };
  const ALBUM_TO_POLYGON_KEY = {
    paris: "eu:250",
    seville: "eu:724",
    porto: "eu:620",
    airshow: "eu:620",
    munich: "eu:276",
    romania: "eu:642",
    beijing: "cn:110000",
    shanxi: "cn:140000",
    changchun: "cn:220000",
    yanbian: "cn:220000",
    fuyuan: "cn:230000",
    mohe: "cn:230000",
    shanghai: "cn:310000",
    ningbo: "cn:330000",
    luoyang: "cn:410000",
    wuhan: "cn:420000",
    longxi: "cn:620000"
  };
  let worldMap = null;
  let worldTileLayer = null;
  let worldMarkersLayer = null;
  let inlineMap = null;
  let inlineTileLayer = null;
  let inlineMarkersLayer = null;
  let journalMap = null;
  let journalTileLayer = null;
  let journalMarkersLayer = null;
  let journalMarkersById = Object.create(null);
  let journalLastSlug = null;
  let journalUseGcj02 = false;
  let miniGlobeAnimId = null;

  /* ==================== HELPERS ==================== */
  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatRichText(str) {
    return esc(str).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  }

  function getLandFeatures() {
    if (!heroLandFeatures && window.WORLD_LAND_TOPO && window.topojson) {
      heroLandFeatures = window.topojson.feature(
        window.WORLD_LAND_TOPO,
        window.WORLD_LAND_TOPO.objects.land
      ).features;
    }
    return heroLandFeatures || [];
  }

  function polyRingCentroid(ring) {
    if (!ring || !ring.length) return [0, 0];
    let sx = 0, sy = 0;
    for (let i = 0; i < ring.length; i++) {
      sx += ring[i][0];
      sy += ring[i][1];
    }
    return [sx / ring.length, sy / ring.length];
  }

  function getFeatureVisitTier(d) {
    if (!d || !d.properties) return "none";
    if (d.properties.isChinaProvince) {
      if (d.properties.visitStatus === "published" || d.properties.visited) return "published";
      if (d.properties.visitStatus === "footprint" || d.properties.footprint) return "footprint";
      return "none";
    }
    return d.properties.visitedEurope ? "published" : "none";
  }

  function isFeatureHighlighted(d) {
    return getFeatureVisitTier(d) === "published";
  }

  function getPolygonKey(d) {
    if (!d) return "";
    const p = d.properties || {};
    if (p.isChinaProvince) return `cn:${String(p.adcode || p.name || "")}`;
    const idStr = String(d.id || "");
    if (p.visitedEurope && EUROPE_COUNTRY_META[idStr]) return `eu:${idStr}`;
    return `w:${idStr || p.name || ""}`;
  }

  function getFeatureFocusLatLng(d, clickCoords) {
    const geom = d && d.geometry;
    if (!geom || !geom.coordinates) {
      return clickCoords && typeof clickCoords.lat === "number"
        ? { lat: clickCoords.lat, lng: clickCoords.lng }
        : { lat: 35, lng: 105 };
    }
    let bestRing = null;
    let bestSpanScore = -1;
    const inspectRing = ring => {
      if (!ring || !ring.length) return;
      let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
      for (let i = 0; i < ring.length; i++) {
        const lon = ring[i][0], lat = ring[i][1];
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
      const span = Math.max(0.01, (maxLon - minLon) * (maxLat - minLat));
      if (span > bestSpanScore) {
        bestSpanScore = span;
        bestRing = { minLon, maxLon, minLat, maxLat, ring };
      }
    };
    if (geom.type === "Polygon") {
      inspectRing(geom.coordinates[0]);
    } else if (geom.type === "MultiPolygon") {
      geom.coordinates.forEach(poly => inspectRing(poly && poly[0]));
    }
    if (!bestRing) {
      return clickCoords && typeof clickCoords.lat === "number"
        ? { lat: clickCoords.lat, lng: clickCoords.lng }
        : { lat: 35, lng: 105 };
    }
    const lonSpan = bestRing.maxLon - bestRing.minLon;
    const latSpan = bestRing.maxLat - bestRing.minLat;
    // For huge countries (Russia/USA/Canada/Brazil/Australia), zoom right where user clicked!
    if ((lonSpan > 32 || latSpan > 26) && clickCoords && typeof clickCoords.lat === "number") {
      return { lat: clickCoords.lat, lng: clickCoords.lng };
    }
    return {
      lat: (bestRing.minLat + bestRing.maxLat) / 2,
      lng: (bestRing.minLon + bestRing.maxLon) / 2
    };
  }

  function pickAlbumForPolygon(d, clickCoords) {
    if (!d) return null;
    const p = d.properties || {};
    let slugs = null;
    if (p.isChinaProvince) {
      slugs = CHINA_PROV_TO_SLUGS[String(p.adcode || "")] || null;
    } else if (p.visitedEurope) {
      const meta = EUROPE_COUNTRY_META[String(d.id || "")];
      slugs = meta ? meta.slugs : null;
    }
    if (!slugs || !slugs.length) return null;
    const cands = slugs.map(s => ALBUM_BY_SLUG[s]).filter(Boolean);
    if (!cands.length) return null;
    if (cands.length === 1 || !clickCoords || typeof clickCoords.lat !== "number") {
      return cands[0];
    }
    let best = cands[0];
    let bestDist = Infinity;
    cands.forEach(alb => {
      const dLat = (alb.lat || 0) - clickCoords.lat;
      const dLng = ((alb.lng || 0) - clickCoords.lng) * Math.cos(clickCoords.lat * Math.PI / 180);
      const dist = dLat * dLat + dLng * dLng;
      if (dist < bestDist) {
        bestDist = dist;
        best = alb;
      }
    });
    return best;
  }

  function syncDesktopNavHighlight(slug) {
    document.querySelectorAll("#globeAlbumList .globe-album-link").forEach(a => {
      const hit = Boolean(slug) && a.getAttribute("data-slug") === slug;
      a.classList.toggle("is-globe-synced", hit);
    });
  }

  function getCountryFeatures() {
    if (!heroCountryFeatures && window.WORLD_COUNTRIES_TOPO && window.topojson) {
      const rawWorld = window.topojson.feature(
        window.WORLD_COUNTRIES_TOPO,
        window.WORLD_COUNTRIES_TOPO.objects.countries
      ).features;
      const merged = [];
      const hasChinaProv = !!(window.CHINA_PROVINCES_GEO && window.CHINA_PROVINCES_GEO.features);

      rawWorld.forEach(f => {
        const idStr = String(f.id);
        // Replace coarse whole-China (156) & separated Taiwan (158) with unified 34 Chinese provinces (including Taiwan Province!)
        if (hasChinaProv && (idStr === "156" || idStr === "158")) return;

        // Split France (250) MultiPolygon so ONLY Metropolitan Europe is highlighted (NOT French Guiana in South America!)
        if (idStr === "250" && f.geometry && f.geometry.type === "MultiPolygon") {
          const euPolys = [];
          const overseasPolys = [];
          f.geometry.coordinates.forEach(poly => {
            const [cx, cy] = polyRingCentroid(poly[0]);
            if (cx > -12 && cx < 15 && cy > 38 && cy < 55) euPolys.push(poly);
            else overseasPolys.push(poly);
          });
          if (euPolys.length) {
            merged.push({
              type: "Feature",
              id: "250",
              properties: { ...(f.properties || {}), visitedEurope: true },
              geometry: { type: "MultiPolygon", coordinates: euPolys }
            });
          }
          if (overseasPolys.length) {
            merged.push({
              type: "Feature",
              id: "250_overseas",
              properties: { ...(f.properties || {}), visitedEurope: false },
              geometry: { type: "MultiPolygon", coordinates: overseasPolys }
            });
          }
          return;
        }

        merged.push({
          ...f,
          properties: {
            ...(f.properties || {}),
            visitedEurope: VISITED_EUROPE_IDS.has(idStr)
          }
        });
      });

      if (hasChinaProv) {
        window.CHINA_PROVINCES_GEO.features.forEach(pf => merged.push(pf));
      }
      heroCountryFeatures = merged;
    }
    return heroCountryFeatures || getLandFeatures();
  }

  /* ---- China-friendly Dual-Region Basemap & Exact WGS-84 -> GCJ-02 Transform ---- */
  function isChinaCoord(lat, lon) {
    return lat >= 18.0 && lat <= 55.0 && lon >= 73.0 && lon <= 136.0;
  }

  function isChinaSketchMap(smap) {
    if (!smap || !smap.spots || !smap.spots.length) return false;
    let sumLat = 0, sumLon = 0, n = 0;
    smap.spots.forEach(s => {
      if (typeof s.lat === "number" && typeof s.lon === "number") {
        sumLat += s.lat;
        sumLon += s.lon;
        n += 1;
      }
    });
    return n > 0 && isChinaCoord(sumLat / n, sumLon / n);
  }

  function wgs84ToGcj02(wgLat, wgLon) {
    if (!isChinaCoord(wgLat, wgLon)) return [wgLat, wgLon];
    const a = 6378245.0;
    const ee = 0.00669342162296594323;
    const x = wgLon - 105.0;
    const y = wgLat - 35.0;
    let dLat = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    dLat += (20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0 / 3.0;
    dLat += (20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin(y / 3.0 * Math.PI)) * 2.0 / 3.0;
    dLat += (160.0 * Math.sin(y / 12.0 * Math.PI) + 320.0 * Math.sin(y * Math.PI / 30.0)) * 2.0 / 3.0;
    let dLon = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    dLon += (20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0 / 3.0;
    dLon += (20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin(x / 3.0 * Math.PI)) * 2.0 / 3.0;
    dLon += (150.0 * Math.sin(x / 12.0 * Math.PI) + 300.0 * Math.sin(x / 30.0 * Math.PI)) * 2.0 / 3.0;
    const radLat = wgLat / 180.0 * Math.PI;
    let magic = Math.sin(radLat);
    magic = 1 - ee * magic * magic;
    const sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180.0) / ((a * (1 - ee)) / (magic * sqrtMagic) * Math.PI);
    dLon = (dLon * 180.0) / (a / sqrtMagic * Math.cos(radLat) * Math.PI);
    return [wgLat + dLat, wgLon + dLon];
  }

  function toMapLatLng(lat, lon, useGcj02) {
    return useGcj02 ? wgs84ToGcj02(lat, lon) : [lat, lon];
  }

  function createBasemapLayer(style, region) {
    const L = window.L;
    const isChina = region === "china";
    if (isChina) {
      // AutoNavi / Gaode: 20-90ms direct access in mainland China & globally, full z=18 incl. Longxi/Mohe/Changchun
      if (style === "satellite") {
        return L.layerGroup([
          L.tileLayer(
            "https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}",
            { subdomains: "1234", attribution: "Tiles &copy; 高德地图 AutoNavi", maxZoom: 19, maxNativeZoom: 18 }
          ),
          L.tileLayer(
            "https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}",
            { subdomains: "1234", maxZoom: 19, maxNativeZoom: 18, opacity: 0.9 }
          )
        ]);
      }
      const cls = style === "dark" ? "osm-tile-dark" : (style === "light" ? "osm-tile-light" : "");
      return L.tileLayer(
        "https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}",
        { subdomains: "1234", attribution: "Tiles &copy; 高德地图 AutoNavi", maxZoom: 19, maxNativeZoom: 18, className: cls }
      );
    }

    // Europe & Global: Esri World_Street_Map / World_Imagery (direct HTTPS access in China & globally, full z=18 in EU, native WGS-84)
    if (style === "satellite") {
      return L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { attribution: "Tiles &copy; Esri", maxZoom: 19, maxNativeZoom: 17 }
      );
    }
    const cls = style === "dark" ? "osm-tile-dark" : (style === "light" ? "osm-tile-light" : "");
    return L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
      { attribution: "Tiles &copy; Esri", maxZoom: 19, maxNativeZoom: 18, className: cls }
    );
  }

  /* ==================== THEME TOGGLE (Synced with Qzl's Blog Butterfly Theme) ==================== */
  function readBlogSavedTheme() {
    try {
      const raw = localStorage.getItem("theme");
      if (!raw) return "light";
      const parsed = JSON.parse(raw);
      if (parsed && parsed.expiry && Date.now() > parsed.expiry) return "light";
      return parsed && parsed.value === "dark" ? "darkroom" : "light";
    } catch (_) {
      return "light";
    }
  }

  function writeBlogSavedTheme(theme) {
    try {
      const val = theme === "darkroom" ? "dark" : "light";
      localStorage.setItem("theme", JSON.stringify({
        value: val,
        expiry: Date.now() + 2 * 86400000
      }));
    } catch (_) {}
  }

  function setTheme(theme, persistBlog) {
    state.theme = theme === "darkroom" ? "darkroom" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute("content", state.theme === "darkroom" ? "#0c0d11" : "#ffffff");
    }
    const gBtn = document.getElementById("globeThemeBtn");
    const sLbl = document.getElementById("sidebarThemeLabel");
    if (gBtn) gBtn.textContent = state.theme === "darkroom" ? "白昼 Gallery" : "暗房 Darkroom";
    if (sLbl) sLbl.textContent = state.theme === "darkroom" ? "Gallery · 画廊白昼" : "Darkroom · 暗房模式";
    if (persistBlog) writeBlogSavedTheme(state.theme);
    applyHeroGlobeTheme();
  }

  function toggleTheme() {
    setTheme(state.theme === "light" ? "darkroom" : "light", true);
    if (typeof reactXiaoliToTheme === "function") reactXiaoliToTheme(state.theme);
  }

  /* ==================== MOBILE NAVIGATION DRAWER ==================== */
  function openMobileNav() {
    document.body.classList.add("mobile-nav-open");
    const bd = document.getElementById("mobileNavBackdrop");
    const btn = document.getElementById("mobileMenuBtn");
    if (bd) bd.hidden = false;
    if (btn) btn.setAttribute("aria-expanded", "true");
  }

  function closeMobileNav() {
    document.body.classList.remove("mobile-nav-open");
    const bd = document.getElementById("mobileNavBackdrop");
    const btn = document.getElementById("mobileMenuBtn");
    if (bd) bd.hidden = true;
    if (btn) btn.setAttribute("aria-expanded", "false");
  }

  function setMobileBarTitle(text) {
    const el = document.getElementById("mobileBarTitle");
    if (el) el.textContent = text || "摄影集";
  }

  /* ==================== VIEW 1: INTERACTIVE 3D GLOBE ==================== */
  function buildGlobePoints() {
    const pts = [];
    DATA.albums.forEach(alb => {
      if (alb.type === "COLLECTION" || alb.slug === "airshow" || alb.slug === "cosmos") return;
      const upcoming = alb.status === "upcoming";
      pts.push({
        slug: alb.slug,
        lat: alb.lat,
        lng: alb.lng,
        radius: upcoming ? 0.20 : 0.24,
        upcoming,
        label: alb.title + " · " + alb.title_cn
      });
    });
    return pts;
  }

  function buildGlobeArcs(style) {
    const isRich = style === "relief" || style === "night";
    const routes = [
      // Published Europe routes (West + Central + Transylvania)
      ["paris", "seville", "eu"],
      ["seville", "porto", "eu"],
      ["porto", "paris", "eu"],
      ["paris", "munich", "eu"],
      ["munich", "romania", "eu"],
      // Trans-Eurasian great-circle bridges
      ["romania", "shanxi", "bridge"],
      ["munich", "mohe", "bridge"],
      // Published China 11-region corridor + Cosmos dark-sky observatory
      ["fuyuan", "mohe", "cn"],
      ["fuyuan", "yanbian", "cn"],
      ["yanbian", "changchun", "cn"],
      ["changchun", "beijing", "cn"],
      ["beijing", "shanxi", "cn"],
      ["shanxi", "luoyang", "cn"],
      ["luoyang", "longxi", "cn"],
      ["luoyang", "wuhan", "cn"],
      ["wuhan", "shanghai", "cn"],
      ["shanghai", "ningbo", "cn"],
      ["mohe", "beijing", "cn"],
    ];
    const arcs = [];
    routes.forEach(([aSlug, bSlug, kind], idx) => {
      const a = ALBUM_BY_SLUG[aSlug];
      const b = ALBUM_BY_SLUG[bSlug];
      if (!a || !b) return;
      let color;
      if (isRich) {
        if (kind === "bridge") color = ["rgba(251, 191, 36, 0.72)", "rgba(248, 113, 113, 0.72)"];
        else if (kind === "cn") color = ["#f59e0b", "#ef4444"];
        else color = ["#fbbf24", "#f97316"];
      } else {
        if (kind === "bridge") color = ["rgba(180, 83, 9, 0.42)", "rgba(178, 44, 42, 0.48)"];
        else if (kind === "cn") color = ["#b22c2a", "#d97706"];
        else color = ["#dc2626", "#ef4444"];
      }
      arcs.push({
        startLat: a.lat,
        startLng: a.lng,
        endLat: b.lat,
        endLng: b.lng,
        color,
        dashLength: kind === "bridge" ? 0.52 : 0.72,
        dashGap: kind === "bridge" ? 0.34 : 0.24,
        animateTime: 2600 + (idx * 580) % 3200
      });
    });
    return arcs;
  }

  // Hand-tuned cartographic dot orientations ("top" = above dot, "bottom" = below dot, "right" = east of dot)
  // preventing any adjacent city text collision across China & Europe.
  const GLOBE_LABEL_ORIENT = {
    beijing: "right",
    shanxi: "bottom",
    changchun: "top",
    yanbian: "right",
    shanghai: "top",
    ningbo: "bottom",
    mohe: "top",
    fuyuan: "right",
    longxi: "bottom",
    luoyang: "bottom",
    wuhan: "bottom",
    paris: "top",
    porto: "top",
    seville: "bottom",
    munich: "bottom",
    romania: "right",
  };

  function buildGlobeLabels() {
    return DATA.albums
      .filter(a => a.type !== "COLLECTION" && a.slug !== "airshow" && a.slug !== "cosmos")
      .map(a => ({
        slug: a.slug,
        lat: a.lat,
        lng: a.lng,
        text: a.title,
        orient: GLOBE_LABEL_ORIENT[a.slug] || "bottom",
        upcoming: a.status === "upcoming"
      }));
  }

  function applyHeroGlobeStyle(style) {
    state.globeStyle = style || "atlas";
    const viewEl = document.getElementById("view-globe");
    if (viewEl) viewEl.setAttribute("data-globe-style", state.globeStyle);
    const xlRoot = document.getElementById("xiaoliCompanion");
    if (xlRoot) xlRoot.setAttribute("data-globe-style", state.globeStyle);
    document.querySelectorAll("[data-gstyle]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-gstyle") === state.globeStyle);
    });
    if (!heroGlobe) return;

    const landFeatures = getLandFeatures();
    const countryFeatures = getCountryFeatures();
    const isDark = state.theme === "darkroom";

    if (state.globeStyle === "atlas") {
      // Restrained Architectural Monochrome Globe with World Borders + Unified China 34 Provinces (Taiwan included) + Visited Highlights
      heroGlobe
        .globeImageUrl(null)
        .bumpImageUrl(null)
        .showAtmosphere(true)
        .atmosphereColor(isDark ? "#334155" : "#cbd5e1")
        .atmosphereAltitude(0.10)
        .showGraticules(true)
        .polygonsData(countryFeatures)
        .polygonCapColor(d => {
          const tier = getFeatureVisitTier(d);
          const isCn = !!(d.properties && d.properties.isChinaProvince);
          const isAct = Boolean(activeGlobePolygonKey) && getPolygonKey(d) === activeGlobePolygonKey;
          if (isAct) {
            if (isDark) {
              if (tier === "published") return isCn ? "rgba(186, 108, 62, 0.99)" : "rgba(154, 114, 70, 0.99)";
              if (tier === "footprint") return "rgba(44, 128, 142, 0.99)";
              return "rgba(74, 92, 122, 0.98)";
            }
            if (tier === "published") return isCn ? "rgba(232, 168, 110, 0.99)" : "rgba(230, 194, 142, 0.99)";
            if (tier === "footprint") return "rgba(136, 212, 206, 0.99)";
            return "rgba(202, 214, 232, 0.98)";
          }
          if (isDark) {
            if (tier === "published") return isCn ? "rgba(104, 70, 50, 0.98)" : "rgba(74, 64, 52, 0.96)";
            if (tier === "footprint") return "rgba(32, 76, 86, 0.96)";
            return isCn ? "rgba(38, 45, 60, 0.95)" : "rgba(30, 36, 49, 0.94)";
          }
          if (tier === "published") return isCn ? "rgba(241, 214, 178, 0.99)" : "rgba(238, 226, 206, 0.98)";
          if (tier === "footprint") return "rgba(196, 228, 224, 0.98)";
          return isCn ? "rgba(233, 237, 243, 0.96)" : "rgba(226, 231, 238, 0.94)";
        })
        .polygonSideColor(() => isDark ? "rgba(15, 23, 42, 0.48)" : "rgba(148, 163, 184, 0.22)")
        .polygonStrokeColor(d => {
          const tier = getFeatureVisitTier(d);
          const isCn = !!(d.properties && d.properties.isChinaProvince);
          const isAct = Boolean(activeGlobePolygonKey) && getPolygonKey(d) === activeGlobePolygonKey;
          if (isAct) {
            if (tier === "footprint") return isDark ? "#7ef4f0" : "#0e7490";
            return isDark ? "#fbbf24" : "#b91c1c";
          }
          if (isDark) {
            if (tier === "published") return isCn ? "#e2a273" : "#cbd5e1";
            if (tier === "footprint") return "#5fd0d5";
            return isCn ? "#5e6e85" : "#445064";
          }
          if (tier === "published") return isCn ? "#99362e" : "#334155";
          if (tier === "footprint") return "#167a87";
          return isCn ? "#7b8ba1" : "#94a3b8";
        })
        .polygonAltitude(d => {
          const tier = getFeatureVisitTier(d);
          const isCn = !!(d.properties && d.properties.isChinaProvince);
          const isAct = Boolean(activeGlobePolygonKey) && getPolygonKey(d) === activeGlobePolygonKey;
          if (isAct) return tier === "published" ? 0.022 : 0.017;
          if (tier === "published") return 0.014;
          if (tier === "footprint") return 0.0112;
          return isCn ? 0.0092 : 0.0075;
        })
        .polygonLabel(d => {
          if (isTouchPrimaryLanding()) return "";
          const p = d && d.properties;
          if (!p) return "";
          if (p.isChinaProvince) {
            if (p.visitStatus === "published") {
              return `<div class="globe-poly-tip is-pub"><strong>${esc(p.name)}</strong><span>已收录成册 · 点击放大</span></div>`;
            }
            if (p.visitStatus === "footprint") {
              const note = p.footprintNote ? ` · ${esc(p.footprintNote)}` : "";
              return `<div class="globe-poly-tip is-foot"><strong>${esc(p.name)}${note}</strong><span>足迹已至 · 点击聚焦</span></div>`;
            }
            return `<div class="globe-poly-tip is-muted"><strong>${esc(p.name)}</strong><span>点击放大查看</span></div>`;
          }
          if (p.visitedEurope) {
            const meta = EUROPE_COUNTRY_META[String(d.id || "")];
            if (meta) {
              return `<div class="globe-poly-tip is-pub"><strong>${esc(meta.cn)} · ${esc(meta.en)}</strong><span>已收录成册 · 点击放大</span></div>`;
            }
          }
          if (p.name) {
            return `<div class="globe-poly-tip is-muted"><strong>${esc(p.name)}</strong><span>点击放大查看</span></div>`;
          }
          return "";
        })
        .pointColor(d => d.upcoming ? "rgba(100, 116, 139, 0.72)" : "#b91c1c")
        .pointAltitude(0.0142)
        .ringColor(() => t => "rgba(185, 28, 28, " + (0.72 * Math.sqrt(Math.max(0, 1 - t))).toFixed(3) + ")")
        .arcsData(buildGlobeArcs("atlas"))
        .arcStroke(0.52)
        .labelsData(buildGlobeLabels())
        .labelText("text")
        .labelDotOrientation(d => d.orient || "bottom")
        .labelSize(d => d.upcoming ? 0.56 : 0.62)
        .labelDotRadius(d => d.upcoming ? 0.16 : 0.20)
        .labelColor(d => {
          if (isDark) return d.upcoming ? "rgba(148, 163, 184, 0.75)" : "#f8fafc";
          return d.upcoming ? "rgba(100, 116, 139, 0.82)" : "#0f172a";
        })
        .labelResolution(2)
        .labelAltitude(0.017);
    } else if (state.globeStyle === "relief") {
      heroGlobe
        .globeImageUrl("assets/vendor/earth-blue-marble.jpg")
        .bumpImageUrl("assets/vendor/earth-topology.png")
        .showAtmosphere(true)
        .atmosphereColor("#60a5fa")
        .atmosphereAltitude(0.18)
        .showGraticules(false)
        .polygonsData([])
        .pointColor(d => d.upcoming ? "rgba(147, 197, 253, 0.85)" : "#fbbf24")
        .pointAltitude(0.006)
        .ringColor(() => t => "rgba(251, 191, 36, " + Math.sqrt(Math.max(0, 1 - t)).toFixed(3) + ")")
        .arcsData(buildGlobeArcs("relief"))
        .arcStroke(0.68)
        .labelsData(buildGlobeLabels())
        .labelText("text")
        .labelDotOrientation(d => d.orient || "bottom")
        .labelSize(d => d.upcoming ? 0.64 : 0.72)
        .labelDotRadius(d => d.upcoming ? 0.20 : 0.24)
        .labelColor(d => d.upcoming ? "rgba(219, 234, 254, 0.78)" : "rgba(255, 251, 235, 0.96)")
        .labelResolution(2)
        .labelAltitude(0.010);
    } else if (state.globeStyle === "night") {
      heroGlobe
        .globeImageUrl("assets/vendor/earth-night.jpg")
        .bumpImageUrl("assets/vendor/earth-topology.png")
        .showAtmosphere(true)
        .atmosphereColor("#3b82f6")
        .atmosphereAltitude(0.21)
        .showGraticules(false)
        .polygonsData([])
        .pointColor(d => d.upcoming ? "rgba(147, 197, 253, 0.88)" : "#f59e0b")
        .pointAltitude(0.006)
        .ringColor(() => t => "rgba(251, 191, 36, " + Math.sqrt(Math.max(0, 1 - t)).toFixed(3) + ")")
        .arcsData(buildGlobeArcs("night"))
        .arcStroke(0.72)
        .labelsData(buildGlobeLabels())
        .labelText("text")
        .labelDotOrientation(d => d.orient || "bottom")
        .labelSize(d => d.upcoming ? 0.64 : 0.72)
        .labelDotRadius(d => d.upcoming ? 0.20 : 0.24)
        .labelColor(d => d.upcoming ? "rgba(191, 219, 254, 0.8)" : "#fde68a")
        .labelResolution(2)
        .labelAltitude(0.010);
    } else {
      heroGlobe
        .globeImageUrl(null)
        .bumpImageUrl(null)
        .showAtmosphere(false)
        .showGraticules(true)
        .polygonsData(countryFeatures)
        .polygonCapColor(d => {
          const tier = getFeatureVisitTier(d);
          const isAct = Boolean(activeGlobePolygonKey) && getPolygonKey(d) === activeGlobePolygonKey;
          if (isAct) {
            if (isDark) {
              if (tier === "published") return "rgba(166, 102, 62, 0.96)";
              if (tier === "footprint") return "rgba(44, 128, 142, 0.95)";
              return "rgba(74, 92, 122, 0.92)";
            }
            if (tier === "published") return "rgba(232, 174, 118, 0.98)";
            if (tier === "footprint") return "rgba(138, 214, 206, 0.96)";
            return "rgba(216, 224, 236, 0.94)";
          }
          if (isDark) {
            if (tier === "published") return "rgba(74, 56, 44, 0.90)";
            if (tier === "footprint") return "rgba(28, 66, 74, 0.88)";
            return "rgba(20, 23, 33, 0.84)";
          }
          if (tier === "published") return "rgba(242, 222, 194, 0.94)";
          if (tier === "footprint") return "rgba(206, 234, 230, 0.92)";
          return "rgba(255, 255, 255, 0.82)";
        })
        .polygonSideColor(() => "rgba(255, 255, 255, 0)")
        .polygonStrokeColor(d => {
          const tier = getFeatureVisitTier(d);
          const isAct = Boolean(activeGlobePolygonKey) && getPolygonKey(d) === activeGlobePolygonKey;
          if (isAct) return tier === "footprint" ? (isDark ? "#7ef4f0" : "#0e7490") : (isDark ? "#fbbf24" : "#b91c1c");
          if (tier === "footprint") return isDark ? "#5fd0d5" : "#167a87";
          return isDark ? "#5b677b" : "#4b5a6d";
        })
        .polygonAltitude(d => {
          const isAct = Boolean(activeGlobePolygonKey) && getPolygonKey(d) === activeGlobePolygonKey;
          return isAct ? 0.012 : 0.004;
        })
        .polygonLabel(d => {
          if (isTouchPrimaryLanding()) return "";
          const p = d && d.properties;
          if (!p) return "";
          if (p.isChinaProvince) {
            if (p.visitStatus === "published") {
              return `<div class="globe-poly-tip is-pub"><strong>${esc(p.name)}</strong><span>已收录成册 · 点击放大</span></div>`;
            }
            if (p.visitStatus === "footprint") {
              const note = p.footprintNote ? ` · ${esc(p.footprintNote)}` : "";
              return `<div class="globe-poly-tip is-foot"><strong>${esc(p.name)}${note}</strong><span>足迹已至 · 点击聚焦</span></div>`;
            }
            return `<div class="globe-poly-tip is-muted"><strong>${esc(p.name)}</strong><span>点击放大查看</span></div>`;
          }
          if (p.visitedEurope) {
            const meta = EUROPE_COUNTRY_META[String(d.id || "")];
            if (meta) return `<div class="globe-poly-tip is-pub"><strong>${esc(meta.cn)} · ${esc(meta.en)}</strong><span>已收录成册 · 点击放大</span></div>`;
          }
          return p.name ? `<div class="globe-poly-tip is-muted"><strong>${esc(p.name)}</strong><span>点击放大查看</span></div>` : "";
        })
        .pointColor(d => d.upcoming ? "rgba(239, 68, 68, 0.58)" : "rgba(185, 28, 28, 0.95)")
        .pointAltitude(0.006)
        .ringColor(() => t => "rgba(220, 38, 38, " + (0.72 * Math.sqrt(Math.max(0, 1 - t))).toFixed(3) + ")")
        .arcsData(buildGlobeArcs("minimal"))
        .arcStroke(0.55)
        .labelsData([]);
    }

    // Soften graticule lines for Atlas & Minimal
    try {
      heroGlobe.scene().traverse(obj => {
        if (obj && obj.isLineSegments && obj.material) {
          obj.material.transparent = true;
          obj.material.opacity = state.globeStyle === "atlas" ? 0.16 : 0.22;
        }
      });
    } catch (e) { /* safe */ }

    try {
      const mat = heroGlobe.globeMaterial();
      if (mat) {
        if (state.globeStyle === "atlas") {
          if (mat.color) mat.color.set(isDark ? "#131826" : "#f1f5f9");
          if (mat.emissive) mat.emissive.set(isDark ? "#0d111b" : "#f8fafc");
          mat.emissiveIntensity = isDark ? 0.35 : 0.52;
          mat.transparent = false;
          mat.opacity = 1.0;
          mat.shininess = 8;
        } else if (state.globeStyle === "relief" || state.globeStyle === "night") {
          if (mat.color) mat.color.set("#ffffff");
          if (mat.emissive) mat.emissive.set(state.globeStyle === "night" ? "#0f172a" : "#111827");
          mat.emissiveIntensity = state.globeStyle === "night" ? 0.25 : 0.14;
          mat.transparent = false;
          mat.opacity = 1.0;
          mat.shininess = 14;
          mat.bumpScale = 6;
        } else {
          if (mat.color) mat.color.set(isDark ? "#0e1017" : "#ffffff");
          if (mat.emissive) mat.emissive.set(isDark ? "#0e1017" : "#f8fafc");
          mat.emissiveIntensity = isDark ? 0.4 : 0.85;
          mat.transparent = true;
          mat.opacity = isDark ? 0.86 : 0.62;
          mat.shininess = 0;
        }
        mat.needsUpdate = true;
      }
    } catch (e) { /* safe fallback */ }
  }

  function applyHeroGlobeTheme() {
    if (state.globeStyle === "minimal" || state.globeStyle === "atlas") {
      applyHeroGlobeStyle(state.globeStyle);
    }
  }

  function isTouchPrimaryLanding() {
    return window.innerWidth <= 820 || Boolean(
      window.matchMedia && window.matchMedia("(hover: none) and (pointer: coarse)").matches
    );
  }

  function setActiveGlobePolygon(key) {
    const next = key || null;
    if (activeGlobePolygonKey === next) return;
    activeGlobePolygonKey = next;
    if (!heroGlobe || !heroGlobeReady) return;
    if (state.globeStyle === "atlas" || state.globeStyle === "minimal") {
      // Re-evaluate cap color, stroke & altitude smoothly for the active polygon relief pop!
      heroGlobe
        .polygonCapColor(heroGlobe.polygonCapColor())
        .polygonStrokeColor(heroGlobe.polygonStrokeColor())
        .polygonAltitude(heroGlobe.polygonAltitude());
    }
  }

  function showHoverRegionCard(title, badge, detail) {
    const card = document.getElementById("globeHoverCard");
    if (!card) return;
    currentHoverAlbum = null;
    card.innerHTML = `
      <span class="hc-title">${esc(title)}</span>
      <span class="hc-date">${esc(badge)}</span>
      <div class="hc-meta">${esc(detail)}</div>
    `;
    card.onclick = null;
    card.setAttribute("aria-hidden", "false");
    card.classList.add("is-visible");
  }

  function showMobileRegionPreview(title, sub) {
    state.mobileSelectedSlug = null;
    document.querySelectorAll("#mobileGlobeGrid .mgd-chip").forEach(el => el.classList.remove("is-selected"));
    const prev = document.getElementById("mobileGlobePreview");
    if (!prev) return;
    prev.classList.remove("is-idle");
    prev.innerHTML = `
      <div class="mgd-prev-text">
        <span class="mgd-prev-title">${esc(title)}</span>
        <span class="mgd-prev-sub">${esc(sub)}</span>
      </div>
    `;
  }

  function handleGlobePolygonClick(polygon, event, coords) {
    if (!polygon || !heroGlobe || !heroGlobeReady) return;
    if (hoverLeaveTimer) {
      clearTimeout(hoverLeaveTimer);
      hoverLeaveTimer = null;
    }
    const p = polygon.properties || {};
    const polyKey = getPolygonKey(polygon);
    const mobileMode = isTouchPrimaryLanding();

    // 1. Published country or Chinese province -> true bidirectional activation with album!
    const matchedAlb = pickAlbumForPolygon(polygon, coords);
    if (matchedAlb) {
      if (mobileMode) {
        const targetReg = matchedAlb.region === "China" ? "China" : (matchedAlb.region === "Cosmos" ? "Cosmos" : "Europe");
        if (state.mobileDockRegion !== targetReg) {
          renderMobileGlobeDock(targetReg);
        }
        if (state.mobileSelectedSlug === matchedAlb.slug) {
          location.hash = `#album/${matchedAlb.slug}`;
          return;
        }
        setActiveGlobePolygon(polyKey);
        selectMobileGlobeAlbum(matchedAlb, { scrollChip: true });
      } else {
        // Desktop: 1st click zooms & activates card + left nav; 2nd click on same focused region enters album!
        if (currentHoverAlbum && currentHoverAlbum.slug === matchedAlb.slug && activeGlobePolygonKey === polyKey) {
          location.hash = `#album/${matchedAlb.slug}`;
          return;
        }
        setActiveGlobePolygon(polyKey);
        showHoverCard(matchedAlb);
        syncDesktopNavHighlight(matchedAlb.slug);
        focusGlobeOnAlbum(matchedAlb, { mobile: false });
        scheduleGlobeReset(9000);
      }
      return;
    }

    // 2. Footprint (visited, unarchived) Chinese province OR any exploratory province/country
    const controls = heroGlobe.controls();
    if (controls) controls.autoRotate = false;

    const focusPt = getFeatureFocusLatLng(polygon, coords);
    const latOffset = mobileMode ? -3.2 : 0;
    const tier = getFeatureVisitTier(polygon);
    const baseAlt = state.globeStyle === "atlas" ? 0.0142 : 0.005;
    setActiveGlobePolygon(polyKey);
    syncDesktopNavHighlight(null);

    if (tier === "footprint") {
      const note = p.footprintNote ? ` · ${p.footprintNote}` : "";
      const title = `${p.name || "中国省份"}${note}`;
      heroGlobe.pointOfView({ lat: focusPt.lat + latOffset, lng: focusPt.lng, altitude: mobileMode ? 1.44 : 1.08 }, 900);
      heroGlobe.pointAltitude(baseAlt);
      heroGlobe.ringsData([
        { lat: focusPt.lat, lng: focusPt.lng, maxR: 7.2, propagationSpeed: 1.0, repeatPeriod: 1500 }
      ]);
      if (mobileMode) {
        if (state.mobileDockRegion !== "China") renderMobileGlobeDock("China");
        showMobileRegionPreview(title, "足迹已至 · 影像整理中");
      } else {
        showHoverRegionCard(title, "Footprint · 足迹已至", "曾到此地留足 · 影像资料待整理入册");
        scheduleGlobeReset(8000);
      }
      if (typeof setXiaoliBubble === "function") {
        setXiaoliBubble(`${title} · 足迹已至，影像待整理 ✦`, 5200);
      }
      return;
    }

    // 3. Any other province or country on Earth -> gentle zoom & exploration pulse
    const regionName = p.name || "远方坐标";
    heroGlobe.pointOfView({ lat: focusPt.lat + latOffset, lng: focusPt.lng, altitude: mobileMode ? 1.62 : 1.28 }, 900);
    heroGlobe.pointAltitude(baseAlt);
    heroGlobe.ringsData([
      { lat: focusPt.lat, lng: focusPt.lng, maxR: 6.0, propagationSpeed: 0.9, repeatPeriod: 1650 }
    ]);
    if (mobileMode) {
      showMobileRegionPreview(regionName, "尚未留影 · 也许是下一程");
    } else {
      showHoverRegionCard(regionName, "Uncharted · 探索模式", "此处尚未收录胶片 · 期待下一次快门");
      scheduleGlobeReset(7000);
    }
    if (typeof setXiaoliBubble === "function") {
      setXiaoliBubble(`${regionName} · 尚未留影 · 也许是下一程 ✦`, 4600);
    }
  }

  function handleGlobeDirectSelect(datum) {
    if (!datum || !datum.slug) return;
    const alb = ALBUM_BY_SLUG[datum.slug];
    if (!alb) return;
    if (isTouchPrimaryLanding()) {
      const targetReg = alb.region === "China" ? "China" : (alb.region === "Cosmos" ? "Cosmos" : "Europe");
      if (state.mobileDockRegion !== targetReg) {
        renderMobileGlobeDock(targetReg);
      }
      if (state.mobileSelectedSlug === alb.slug) {
        location.hash = `#album/${alb.slug}`;
        return;
      }
      selectMobileGlobeAlbum(alb, { scrollChip: true });
    } else {
      location.hash = `#album/${alb.slug}`;
    }
  }

  function showGlobeMountStatus(text, showRetry) {
    const mount = document.getElementById("globeMount");
    if (!mount) return;
    let pill = mount.querySelector(".async-status-pill");
    if (!text) {
      if (pill) pill.remove();
      return;
    }
    if (!pill) {
      pill = document.createElement("div");
      pill.className = "async-status-pill";
      mount.appendChild(pill);
    }
    pill.innerHTML = showRetry
      ? `<span>${esc(text)}</span><button type="button" class="async-retry-btn" data-retry-globe="1">点击重试</button>`
      : `<span>${esc(text)}</span>`;
    const btn = pill.querySelector("[data-retry-globe]");
    if (btn) {
      btn.addEventListener("click", () => {
        globeBundlePromise = null;
        initHeroGlobe();
      });
    }
  }

  let hero2dAnimId = null;
  let hero2dCanvas = null;

  function stopHero2DPlaceholder() {
    if (hero2dAnimId) {
      cancelAnimationFrame(hero2dAnimId);
      hero2dAnimId = null;
    }
    if (hero2dCanvas) {
      const c = hero2dCanvas;
      hero2dCanvas = null;
      c.classList.add("is-fading");
      setTimeout(() => { if (c.parentNode) c.remove(); }, 340);
    }
  }

  function startHero2DPlaceholder(mount) {
    if (heroGlobeReady || !mount || hero2dCanvas) return;
    if (!window.d3 || !window.topojson || !window.WORLD_LAND_TOPO) return;
    const canvas = document.createElement("canvas");
    canvas.className = "globe-2d-placeholder";
    canvas.setAttribute("aria-hidden", "true");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
    mount.appendChild(canvas);
    hero2dCanvas = canvas;

    const ctx = canvas.getContext("2d");
    const dots = computeLandDots();
    const isMob = vw <= 820;
    const R = Math.min(vw, vh) * (isMob ? 0.34 : 0.32) * dpr;
    const cx = (vw * 0.5) * dpr;
    const cy = (vh * (isMob ? 0.42 : 0.50)) * dpr;
    let rotY = -1.1;
    const tiltX = 0.55;

    function drawFrame() {
      if (!hero2dCanvas || heroGlobeReady || state.route.view !== "globe") {
        stopHero2DPlaceholder();
        return;
      }
      rotY += 0.0042;
      const isDark = state.theme === "darkroom" || state.globeStyle === "night" || state.globeStyle === "relief";
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const grad = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.25, R * 0.1, cx, cy, R);
      if (isDark) {
        grad.addColorStop(0, "rgba(38,48,68,0.58)");
        grad.addColorStop(1, "rgba(15,20,32,0.86)");
      } else {
        grad.addColorStop(0, "rgba(255,255,255,0.92)");
        grad.addColorStop(1, "rgba(226,232,240,0.72)");
      }
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
      const cosX = Math.cos(tiltX), sinX = Math.sin(tiltX);
      for (let i = 0; i < dots.length; i++) {
        const [x, y, z] = dots[i];
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        const y2 = y * cosX - z1 * sinX;
        const z2 = y * sinX + z1 * cosX;
        if (z2 <= 0) continue;
        const px = cx + x1 * R;
        const py = cy - y2 * R;
        const alpha = 0.15 + z2 * 0.5;
        ctx.fillStyle = isDark ? `rgba(180,196,220,${alpha.toFixed(2)})` : `rgba(55,65,81,${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(px, py, (1.1 + z2 * 0.85) * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
      hero2dAnimId = requestAnimationFrame(drawFrame);
    }
    drawFrame();
  }

  function initHeroGlobe() {
    if (heroGlobe) {
      resizeHeroGlobe();
      if (typeof heroGlobe.resumeAnimation === "function") heroGlobe.resumeAnimation();
      if (heroGlobe.controls) heroGlobe.controls().autoRotate = true;
      return;
    }
    const mount = document.getElementById("globeMount");
    if (!mount) return;
    if (typeof window.Globe !== "function" || !window.topojson || !window.WORLD_COUNTRIES_TOPO || !window.CHINA_PROVINCES_GEO) {
      showGlobeMountStatus("正在载入 3D 地球星图…", false);
      ensureMiniGlobeDeps()
        .then(() => {
          if (!heroGlobeReady && state.route.view === "globe") startHero2DPlaceholder(mount);
        })
        .catch(() => {});
      ensureGlobeBundleLoaded()
        .then(() => {
          showGlobeMountStatus("", false);
          if (state.route.view === "globe") initHeroGlobe();
        })
        .catch(() => {
          showGlobeMountStatus("3D 星图加载受阻（下方城市入口仍可直达）", true);
        });
      return;
    }
    showGlobeMountStatus("", false);
    stopHero2DPlaceholder();

    const pts = buildGlobePoints();

    heroGlobe = window.Globe({ animateIn: false })(mount)
      .width(window.innerWidth)
      .height(window.innerHeight)
      .backgroundColor("rgba(0,0,0,0)")
      .showGlobe(true)
      .polygonsTransitionDuration(220)
      .pointsData(pts)
      .pointRadius(d => d.radius)
      .pointsMerge(false)
      .onPointClick(handleGlobeDirectSelect)
      .onLabelClick(handleGlobeDirectSelect)
      .onPolygonClick(handleGlobePolygonClick)
      .onPolygonHover(d => {
        if (mount) mount.style.cursor = d ? "pointer" : "grab";
      })
      .ringsData([])
      .ringMaxRadius("maxR")
      .ringPropagationSpeed("propagationSpeed")
      .ringRepeatPeriod("repeatPeriod")
      .arcColor("color")
      .arcAltitudeAutoScale(0.42)
      .arcDashLength("dashLength")
      .arcDashGap("dashGap")
      .arcDashAnimateTime("animateTime");

    if (typeof heroGlobe.renderer === "function") {
      try {
        heroGlobe.renderer().setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      } catch (_) {}
    }

    applyHeroGlobeStyle(state.globeStyle);

    const controls = heroGlobe.controls();
    if (controls) {
      controls.enabled = true;
      controls.enableZoom = false;
      controls.enablePan = false;
      controls.autoRotate = true;
      controls.autoRotateSpeed = 0.85;
    }

    // Center gracefully across the full Eurasian corridor (Europe on left, China on right)
    const isMob = window.innerWidth <= 820;
    heroGlobe.pointOfView({ lat: isMob ? 36 : 44, lng: 64, altitude: isMob ? 2.55 : 2.08 }, 0);
    heroGlobeReady = true;
    setTimeout(ensureXiaoliSpriteLoaded, 160);
  }

  function resizeHeroGlobe() {
    if (!heroGlobe) return;
    heroGlobe.width(window.innerWidth).height(window.innerHeight);
  }

  function showHoverCard(album) {
    const card = document.getElementById("globeHoverCard");
    if (!card) return;
    currentHoverAlbum = album;
    const tags = (album.locations || []).map(l => l.name);
    if (!tags.length) tags.push(album.subtitle || album.title);
    const trackHtml = tags.map(t => `<span>${esc(t)}</span>`).join("");

    const countText = album.status === "upcoming"
      ? "Archive Slot Ready · 地球仪坐标已接入"
      : `${album.photo_count} Photos · ${album.art_count} Paper Editions`;

    card.innerHTML = `
      <span class="hc-title">${esc(album.title)} · ${esc(album.title_cn)}</span>
      <span class="hc-date">${esc(album.date)}</span>
      <div class="hc-marquee">
        <div class="hc-marquee-track">${trackHtml}</div>
        <div class="hc-marquee-track" aria-hidden="true">${trackHtml}</div>
      </div>
      <div class="hc-meta">${esc(countText)}</div>
      <span class="hc-enter">${album.status === "upcoming" ? "Preview route &rarr;" : "Click to enter &rarr;"}</span>
    `;
    card.onclick = () => {
      location.hash = `#album/${album.slug}`;
    };
    card.onmouseenter = () => {
      if (hoverLeaveTimer) {
        clearTimeout(hoverLeaveTimer);
        hoverLeaveTimer = null;
      }
    };
    card.onmouseleave = () => {
      scheduleGlobeReset();
    };
    card.setAttribute("aria-hidden", "false");
    card.classList.add("is-visible");
  }

  function hideHoverCard() {
    const card = document.getElementById("globeHoverCard");
    if (!card) return;
    currentHoverAlbum = null;
    syncDesktopNavHighlight(null);
    card.classList.remove("is-visible");
    card.setAttribute("aria-hidden", "true");
  }

  function focusGlobeOnAlbum(album, opts) {
    const mobileMode = Boolean(opts && opts.mobile);
    reactXiaoliToAlbum(album);
    setActiveGlobePolygon(ALBUM_TO_POLYGON_KEY[album.slug] || null);
    if (!mobileMode) syncDesktopNavHighlight(album.slug);
    if (!heroGlobe || !heroGlobeReady) return;
    const controls = heroGlobe.controls();
    if (controls) controls.autoRotate = false;

    const baseAlt = state.globeStyle === "atlas" ? 0.0142 : 0.005;
    // On mobile, shift focus latitude slightly south so the pin floats cleanly in the open sky above the compact bottom dock!
    const latOffset = mobileMode ? -3.2 : 0;

    if (album.type === "CUSTOM") {
      heroGlobe.pointOfView({ lat: album.lat + latOffset, lng: album.lng, altitude: mobileMode ? 1.52 : 1.12 }, 900);
      heroGlobe.pointAltitude(baseAlt);
      heroGlobe.ringsData([
        { lat: album.lat, lng: album.lng, maxR: 9.5, propagationSpeed: 1.35, repeatPeriod: 1150 }
      ]);
    } else if (album.type === "COLLECTION") {
      const isChina = album.slug === "china";
      heroGlobe.pointOfView(
        isChina
          ? { lat: 37.5 + latOffset, lng: 112.5, altitude: mobileMode ? 2.10 : 1.48 }
          : { lat: 45.2 + latOffset, lng: 7.5, altitude: mobileMode ? 1.92 : 1.32 },
        900
      );
      heroGlobe.pointAltitude(baseAlt);
      const ringLocs = (album.locations || []).map(l => ({
        lat: l.lat, lng: l.lng, maxR: 5.5, propagationSpeed: 0.9, repeatPeriod: 1550
      }));
      heroGlobe.ringsData(ringLocs);
    } else {
      heroGlobe.pointOfView({ lat: album.lat + latOffset, lng: album.lng, altitude: mobileMode ? 1.48 : 1.08 }, 900);
      heroGlobe.pointAltitude(baseAlt);
      heroGlobe.ringsData([
        { lat: album.lat, lng: album.lng, maxR: 7.5, propagationSpeed: 0.95, repeatPeriod: 1650 }
      ]);
    }
  }

  function onGlobeAlbumEnter(album) {
    if (hoverLeaveTimer) {
      clearTimeout(hoverLeaveTimer);
      hoverLeaveTimer = null;
    }
    showHoverCard(album);
    focusGlobeOnAlbum(album, { mobile: false });
    if (album && album.slug && album.status !== "upcoming" && album.type !== "COLLECTION") {
      ensureAlbumLoaded(album.slug).catch(() => {});
    }
  }

  function scheduleGlobeReset(delayMs) {
    if (hoverLeaveTimer) clearTimeout(hoverLeaveTimer);
    const holdMs = typeof delayMs === "number" ? delayMs : 6000;
    // Hold zoomed destination steadily before smoothly returning!
    hoverLeaveTimer = setTimeout(() => {
      hoverLeaveTimer = null;
      hideHoverCard();
      setActiveGlobePolygon(null);
      if (!heroGlobe || !heroGlobeReady || state.route.view !== "globe") return;
      const baseAlt = state.globeStyle === "atlas" ? 0.0142 : 0.005;
      heroGlobe.pointAltitude(baseAlt);
      heroGlobe.ringsData([]);
      heroGlobe.pointOfView({ lat: 44, lng: 64, altitude: 2.08 }, 1200);
      setTimeout(() => {
        if (!hoverLeaveTimer && !currentHoverAlbum && heroGlobe && heroGlobe.controls && state.route.view === "globe") {
          heroGlobe.controls().autoRotate = true;
          heroGlobe.controls().autoRotateSpeed = 0.65;
          resetXiaoliIdle();
        }
      }, 1250);
    }, holdMs);
  }

  /* ==================== GLOBAL LIVELY STITCH-BLUE XIAOLI COMPANION ==================== */
  const XIAOLI_CITY_LINES = {
    paris: "巴黎塞纳河畔 · 圣母院、先贤祠与富士 3513DI 冷调光影 ✦",
    seville: "塞维利亚暖阳 · 西班牙广场、黄金塔与安达卢西亚彩巷 ✦",
    porto: "波尔图雾桥、青花瓷砖与马托西纽什大西洋暮色 ✦",
    airshow: "杜罗河特技航展 · ±10G 峡谷垂直拉烟！",
    munich: "慕尼黑德意志博物馆 · Do 27 与 Me 262 等你！",
    romania: "克卢日-纳波卡 · 特兰西瓦尼亚三语古城秋光 ✦",
    "europe-2026": "欧洲全卷 · 横跨六地 247 帧胶片与纸上变奏 ✦",
    fuyuan: "华夏东极抚远 · 东经 135° 清明开江破晓 ✦",
    mohe: "神州北极漠河 · 北纬 53° 寒松与白桦驯鹿 ❄",
    yanbian: "长白雾岸朱舟 · 1,770 公斤吉林一号天外星石 ✦",
    changchun: "北国春城 · 一汽解放、长影胶片与北湖荷塘夜色 ✦",
    beijing: "紫禁红墙与北野生灵 · 太和殿丹陛与光束细尾獴 ✦",
    shanxi: "三晋古建 · 绝壁悬空寺与千年无钉应县木塔 ✦",
    luoyang: "十三朝神都 · 龙门卢舍那大佛与明堂宫灯夜 ✦",
    longxi: "陇西古郡社火 · 丙午赤马花灯与北关万灯长街 ✦",
    wuhan: "两江江城 · 孤松苍鹭、黄鹤飞檐与曾侯乙编钟 ✦",
    shanghai: "申城冬日梧桐 · 石库门风云、衡复洋房与静安夜色 ✦",
    ningbo: "书藏古今港通天下 · 南塘青瓷、月湖与海曙鼓楼 ✦",
    china: "华夏行纪全卷 · 十一城山河长卷与传世诗词 ✦",
    cosmos: "观象暗房专章 · 2025 血月臭氧蓝带与殷家山北天极星轨 ✦",
  };

  const XIAOLI_ALBUM_TIPS = [
    "点我可以随机传送到本城一帧隐藏好片 ✦",
    "试着拎起我，拖到屏幕喜欢的位置 ✦",
    "点任意档案胶囊可展开深度风物考据 ✦",
    "点击任意实拍或纸上变奏可进入全屏灯箱 ✦",
    "试试右上角切换「瀑布流」或「暗房模式」✦",
  ];

  // Verified against 8x11 xiaoli_spritesheet_celadon.webp (strictly constant full-volume frames — zero squish!)
  const XIAOLI_SEQS = {
    idle:        [[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,0],[0,1],[0,2],[0,1],[0,0],[0,0],[0,0],[0,0]],
    run_right:   [[1,0],[1,1],[1,2],[1,3],[1,4],[1,5],[1,6],[1,7]],
    run_left:    [[2,0],[2,1],[2,2],[2,3],[2,4],[2,5],[2,6],[2,7]],
    wave:        [[3,0],[3,1],[3,2],[3,1],[3,2],[3,3]],
    hop:         [[4,0],[4,1],[4,2],[4,3],[4,4]],
    sleep_enter: [[5,0],[5,1],[5,2],[5,3],[5,4]],
    sleep_loop:  [[5,4],[5,4],[5,4],[5,4]],
    sleep_wake:  [[5,5],[5,6],[5,7]],
    prance:      [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5]],
    think:       [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5]],
    wink:        [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5]],
    admire:      [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,3],[8,0]],
  };

  let xiaoliMode = "idle";
  let xiaoliModeAfterOneShot = null;
  let xiaoliFrameIdx = 0;
  let xiaoliTickTimer = null;
  let xiaoliPatrolTimer = null;
  let xiaoliBubbleTimer = null;
  let xiaoliLastRandSlug = null;
  let xiaoliRecentSpotlights = [];
  let xiaoliPosX = 0;
  let xiaoliTucked = false;
  let xiaoliLastActivity = Date.now();
  let xiaoliLastArtReact = 0;
  let xiaoliLastScrollReact = 0;
  let xiaoliHovering = false;
  let xiaoliDragging = false;
  let xiaoliHasCustomPos = false;
  let xiaoliSpriteReady = false;
  let xiaoliSpriteLoading = false;

  function ensureXiaoliSpriteLoaded() {
    if (xiaoliSpriteReady || xiaoliSpriteLoading) return;
    xiaoliSpriteLoading = true;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      xiaoliSpriteReady = true;
      xiaoliSpriteLoading = false;
      const el = document.getElementById("xiaoliSprite");
      if (el) {
        el.classList.add("is-sprite-ready");
        const seq = XIAOLI_SEQS[xiaoliMode] || XIAOLI_SEQS.idle;
        const [r, c] = seq[xiaoliFrameIdx % seq.length];
        setXiaoliSpriteFrame(r, c);
      }
    };
    img.onerror = () => {
      xiaoliSpriteLoading = false;
    };
    img.src = "assets/vendor/xiaoli_spritesheet_celadon.webp?v=20261219d";
  }

  function syncModalClass() {
    const dr = document.getElementById("fieldDrawer");
    const lb = document.getElementById("lightbox");
    const pc = document.getElementById("postcardModal");
    const open = (dr && !dr.hidden) || (lb && !lb.hidden) || (pc && !pc.hidden);
    document.body.classList.toggle("modal-open", !!open);
  }

  function setXiaoliSpriteFrame(row, col) {
    if (!xiaoliSpriteReady) return;
    const el = document.getElementById("xiaoliSprite");
    if (!el) return;
    const isMob = window.innerWidth <= 820;
    const cw = isMob ? 68 : 108;
    const ch = isMob ? 74 : 117;
    el.style.backgroundPosition = `-${col * cw}px -${row * ch}px`;
  }

  function setXiaoliSleepingClass(isSleeping) {
    const mv = document.getElementById("xiaoliMover");
    if (mv) mv.classList.toggle("is-sleeping", !!isSleeping);
  }

  function pulseXiaoliHop() {
    const mv = document.getElementById("xiaoliMover");
    if (!mv) return;
    mv.classList.remove("is-hopping");
    void mv.offsetWidth;
    mv.classList.add("is-hopping");
    setTimeout(() => mv.classList.remove("is-hopping"), 500);
  }

  function setXiaoliPos(targetX, durSec) {
    const root = document.getElementById("xiaoliCompanion");
    const mv = document.getElementById("xiaoliMover");
    if (!root || !mv) return;
    const isMob = window.innerWidth <= 820;
    const x = isMob ? 0 : targetX;
    xiaoliPosX = x;
    mv.style.setProperty("--xl-dur", `${durSec || 1.4}s`);
    mv.style.setProperty("--xl-x", `${x}px`);
    root.style.setProperty("--xl-bx", `${Math.round(x * 0.65)}px`);
  }

  function setXiaoliMode(mode, oneShotReturnTo) {
    xiaoliMode = mode;
    xiaoliModeAfterOneShot = oneShotReturnTo || null;
    xiaoliFrameIdx = 0;
    setXiaoliSleepingClass(mode === "sleep_loop" || mode === "sleep_enter");
  }

  function setXiaoliBubble(msg, autoQuietMs) {
    const b = document.getElementById("xiaoliBubble");
    if (!b) return;
    if (msg != null) b.textContent = msg;
    b.classList.remove("is-quiet");
    if (xiaoliBubbleTimer) {
      clearTimeout(xiaoliBubbleTimer);
      xiaoliBubbleTimer = null;
    }
    const ms = autoQuietMs != null ? autoQuietMs : (state.route.view === "globe" ? 0 : 4600);
    if (ms > 0) {
      xiaoliBubbleTimer = setTimeout(() => {
        if (!xiaoliHovering && state.route.view !== "globe") {
          b.classList.add("is-quiet");
        }
      }, ms);
    }
  }

  function wakeXiaoliIfSleeping(nextMode) {
    xiaoliLastActivity = Date.now();
    if (xiaoliMode === "sleep_loop" || xiaoliMode === "sleep_enter") {
      setXiaoliMode("sleep_wake", nextMode || "idle");
      return true;
    }
    return false;
  }

  function reactXiaoliToAlbum(album) {
    if (!album || xiaoliTucked) return;
    xiaoliLastActivity = Date.now();
    setXiaoliMode("wave", "idle");
    setXiaoliBubble(XIAOLI_CITY_LINES[album.slug] || `飞往 ${album.title_cn || album.title} ✦`, 0);
  }

  function resetXiaoliIdle() {
    if (state.route.view !== "globe") return;
    setXiaoliMode("idle");
    setXiaoliBubble("小七伴游 · 点我随机飞跃一城 ✦", 0);
  }

  function reactXiaoliToSpot(spot) {
    if (!spot || xiaoliTucked || state.route.view !== "album") return;
    xiaoliLastActivity = Date.now();
    pulseXiaoliHop();
    setXiaoliMode("wave", "idle");
    const shortName = String(spot.name || "").split("·")[0].trim();
    setXiaoliBubble(
      spot.unphotographed
        ? `延伸地标「${shortName}」· 点按钮可看维基档案 ✦`
        : `飞往「${shortName}」✦ 点缩略图直达实拍`,
      4400
    );
  }

  function reactXiaoliToTheme(theme) {
    if (xiaoliTucked) return;
    xiaoliLastActivity = Date.now();
    setXiaoliMode("wink", "idle");
    setXiaoliBubble(
      theme === "darkroom"
        ? "暗房模式已开启，胶片高光更通透了 ✦"
        : "切回白昼宣纸画廊，光影清朗 ✦",
      state.route.view === "globe" ? 0 : 3800
    );
  }

  function reactXiaoliToToolbar(label) {
    if (xiaoliTucked || state.route.view !== "album") return;
    xiaoliLastActivity = Date.now();
    setXiaoliMode("prance", "idle");
    setXiaoliBubble(`已切换至「${label}」浏览视角 ✦`, 3600);
  }

  function onXiaoliRouteChange(view, slug) {
    const root = document.getElementById("xiaoliCompanion");
    const actor = document.getElementById("xiaoliActor");
    if (!root) return;
    const ctx = view === "album" ? "album" : ((view === "about" || view === "chromatic") ? "about" : "globe");
    root.setAttribute("data-ctx", ctx);
    xiaoliLastActivity = Date.now();
    xiaoliRecentSpotlights = [];
    xiaoliLastArtReact = 0;

    if (ctx === "globe") {
      setXiaoliPos(0, 0.4);
      setXiaoliMode("wave", "idle");
      if (actor) actor.title = "点一点小七，随机飞往欧亚一城！";
      setXiaoliBubble("小七伴游 · 点我随机飞跃一城 ✦", 0);
    } else if (ctx === "album") {
      const alb = ALBUM_BY_SLUG[slug];
      const cityName = alb ? (alb.title_cn || alb.title) : "本城";
      if (actor) actor.title = `点一点小七，随机带你偶遇${cityName}一帧好片！`;
      setXiaoliPos(0, 0.35);
      if (!xiaoliTucked) {
        pulseXiaoliHop();
        setXiaoliMode("hop", "wave");
        const line = (alb && XIAOLI_CITY_LINES[alb.slug])
          ? `抵达${cityName}！点我随机偶遇一帧好片 ✦`
          : "点我带你偶遇本城隐藏好片 ✦";
        setXiaoliBubble(line, 5200);
      }
    } else if (view === "chromatic") {
      if (actor) actor.title = "点一点小七打个招呼！";
      setXiaoliPos(0, 0.35);
      if (!xiaoliTucked) {
        setXiaoliMode("admire", "idle");
        setXiaoliBubble("OKLCh 色彩光谱暗房 · 跨欧亚 18 城按色漫游 ✦", 4800);
      }
    } else {
      if (actor) actor.title = "点一点小七打个招呼！";
      setXiaoliPos(0, 0.35);
      if (!xiaoliTucked) {
        setXiaoliMode("wave", "idle");
        setXiaoliBubble("这里是色彩配方与行纪全览档案 ✦", 4800);
      }
    }
  }

  function triggerXiaoliAlbumGuide() {
    const alb = ALBUM_BY_SLUG[state.route.slug];
    if (!alb) return;
    const seq = buildAlbumSequence(alb, "all").filter(it => it.kind === "photo" || it.kind === "art");
    if (!seq.length) {
      pulseXiaoliHop();
      setXiaoliMode("wave", "idle");
      setXiaoliBubble("这座城市的影像槽位已就绪，敬请期待 ✦", 4000);
      return;
    }
    const fresh = seq.filter(it => !xiaoliRecentSpotlights.includes(it.data.id));
    const pool = fresh.length ? fresh : seq;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    xiaoliRecentSpotlights.push(pick.data.id);
    if (xiaoliRecentSpotlights.length > 6) xiaoliRecentSpotlights.shift();

    pulseXiaoliHop();
    setXiaoliMode("hop", "admire");
    const label = pick.data.cn || pick.data.title || pick.data.id;
    const prefix = pick.kind === "art" ? "纸上变奏偶遇" : "带你偶遇";
    setXiaoliBubble(`${prefix}：《${label}》✦`, 4800);
    jumpToPlateWithSpotlight(pick.data.id, pick.kind);
  }

  function runXiaoliAutonomousPatrol() {
    if (xiaoliTucked || xiaoliDragging || document.body.classList.contains("modal-open")) return;
    if (state.route.view !== "album" && state.route.view !== "about") return;
    if (xiaoliHovering) return;

    const idleMs = Date.now() - xiaoliLastActivity;
    // After 28s of stillness, gently curl up for a cozy nap
    if (idleMs > 28000) {
      if (xiaoliMode !== "sleep_loop" && xiaoliMode !== "sleep_enter") {
        setXiaoliMode("sleep_enter", "sleep_loop");
        setXiaoliBubble("逛展累了，小七打个小盹 zZz", 3200);
      }
      return;
    }
    // Don't interrupt an active run or wave
    if (xiaoliMode !== "idle") return;

    const isMob = window.innerWidth <= 820;
    const r = Math.random();

    if (!isMob && !xiaoliHasCustomPos && r < 0.48) {
      // Lively horizontal patrol trot across bottom-right mini-stage!
      const stops = [-96, -56, -24, 0].filter(x => Math.abs(x - xiaoliPosX) >= 24);
      const nextX = stops[Math.floor(Math.random() * stops.length)] || 0;
      const goingLeft = nextX < xiaoliPosX;
      const dist = Math.abs(nextX - xiaoliPosX);
      const durMs = Math.max(950, Math.round(dist * 18));
      setXiaoliMode(goingLeft ? "run_left" : "run_right");
      setXiaoliPos(nextX, (durMs / 1000).toFixed(2));
      setTimeout(() => {
        if (xiaoliMode === "run_left" || xiaoliMode === "run_right") {
          const finishMoves = ["admire", "think", "wink", "prance"];
          setXiaoliMode(finishMoves[Math.floor(Math.random() * finishMoves.length)], "idle");
        }
      }, durMs);
    } else if (r < 0.80) {
      // Expressive in-place quirk (zero horizontal squish!)
      const quirks = ["admire", "think", "prance", "wink"];
      setXiaoliMode(quirks[Math.floor(Math.random() * quirks.length)], "idle");
    } else {
      // Gentle occasional companion tip
      const tip = XIAOLI_ALBUM_TIPS[Math.floor(Math.random() * XIAOLI_ALBUM_TIPS.length)];
      setXiaoliMode("wave", "idle");
      setXiaoliBubble(tip, 4400);
    }
  }

  function initXiaoliCompanion() {
    const root = document.getElementById("xiaoliCompanion");
    const actor = document.getElementById("xiaoliActor");
    const tuckBtn = document.getElementById("xiaoliTuckBtn");
    const wakeBtn = document.getElementById("xiaoliWakeBtn");
    if (!root || !actor) return;

    try {
      if (sessionStorage.getItem("xiaoli_tucked") === "1") {
        xiaoliTucked = true;
        root.classList.add("is-tucked");
      }
    } catch (_) {}

    const tick = () => {
      if (!xiaoliTucked && !document.body.classList.contains("modal-open")) {
        const seq = XIAOLI_SEQS[xiaoliMode] || XIAOLI_SEQS.idle;
        const [r, c] = seq[xiaoliFrameIdx % seq.length];
        setXiaoliSpriteFrame(r, c);
        xiaoliFrameIdx += 1;
        if (xiaoliFrameIdx >= seq.length) {
          xiaoliFrameIdx = 0;
          if (xiaoliModeAfterOneShot) {
            const nxt = xiaoliModeAfterOneShot;
            xiaoliModeAfterOneShot = null;
            // Chain sleep_enter -> sleep_loop seamlessly
            if (nxt === "sleep_loop") setXiaoliMode("sleep_loop");
            else if (nxt === "wave" && xiaoliMode === "hop") setXiaoliMode("wave", "idle");
            else setXiaoliMode(nxt);
          }
        }
      }
      const fast = xiaoliMode === "run_left" || xiaoliMode === "run_right" || xiaoliMode === "hop";
      xiaoliTickTimer = setTimeout(tick, fast ? 140 : 210);
    };
    if (xiaoliTickTimer) clearTimeout(xiaoliTickTimer);
    tick();

    if (xiaoliPatrolTimer) clearInterval(xiaoliPatrolTimer);
    xiaoliPatrolTimer = setInterval(runXiaoliAutonomousPatrol, 9500);

    const triggerRandomFlight = () => {
      const cities = DATA.albums.filter(a => a.status === "published" && a.type !== "COLLECTION");
      if (!cities.length) return;
      const pool = cities.filter(c => c.slug !== xiaoliLastRandSlug);
      const pick = pool[Math.floor(Math.random() * pool.length)] || cities[0];
      xiaoliLastRandSlug = pick.slug;
      pulseXiaoliHop();
      setXiaoliMode("run_right");
      onGlobeAlbumEnter(pick);
      setXiaoliBubble(`随机飞跃：${pick.title_cn}！点卡片进入 ✦`, 0);
      setTimeout(() => {
        if (xiaoliMode === "run_right") setXiaoliMode("wave", "idle");
      }, 1150);
      scheduleGlobeReset();
    };

    // Smooth free dragging anywhere on the viewport (Pointer Events, desktop + touch!)
    let dragPointerId = null;
    let dragStartX = 0, dragStartY = 0;
    let dragOrigLeft = 0, dragOrigTop = 0;
    let dragMoved = false;
    let suppressNextClick = false;

    const clampRootToViewport = (left, top) => {
      const rect = root.getBoundingClientRect();
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const minLeft = 8;
      const maxLeft = Math.max(minLeft, vw - rect.width - 8);
      const minTop = 8;
      const maxTop = Math.max(minTop, vh - rect.height - 8);
      return {
        left: Math.min(maxLeft, Math.max(minLeft, left)),
        top: Math.min(maxTop, Math.max(minTop, top)),
      };
    };

    actor.addEventListener("pointerdown", e => {
      ensureXiaoliSpriteLoaded();
      if (e.button !== 0 && e.pointerType === "mouse") return;
      xiaoliLastActivity = Date.now();
      dragPointerId = e.pointerId;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      const rect = root.getBoundingClientRect();
      dragOrigLeft = rect.left;
      dragOrigTop = rect.top;
      dragMoved = false;
      try { actor.setPointerCapture(e.pointerId); } catch (_) {}
    });

    actor.addEventListener("pointermove", e => {
      if (dragPointerId !== e.pointerId) return;
      const dx = e.clientX - dragStartX;
      const dy = e.clientY - dragStartY;
      if (!dragMoved && Math.hypot(dx, dy) > 6) {
        dragMoved = true;
        xiaoliDragging = true;
        xiaoliHasCustomPos = true;
        root.classList.add("is-dragging");
        setXiaoliPos(0, 0);
        wakeXiaoliIfSleeping("prance");
        setXiaoliMode("prance");
        setXiaoliBubble("被拎起来啦~ 拖动放到喜欢的位置 ✦", 0);
      }
      if (!dragMoved) return;
      const clamped = clampRootToViewport(dragOrigLeft + dx, dragOrigTop + dy);
      root.style.left = `${Math.round(clamped.left)}px`;
      root.style.top = `${Math.round(clamped.top)}px`;
      root.style.right = "auto";
      root.style.bottom = "auto";
    });

    const endDrag = e => {
      if (dragPointerId !== e.pointerId) return;
      try { actor.releasePointerCapture(e.pointerId); } catch (_) {}
      dragPointerId = null;
      if (dragMoved) {
        xiaoliDragging = false;
        root.classList.remove("is-dragging");
        suppressNextClick = true;
        setTimeout(() => { suppressNextClick = false; }, 120);
        pulseXiaoliHop();
        setXiaoliMode("wave", "idle");
        setXiaoliBubble("降落新据点！这里视野真不错 ✦", 3600);
      }
    };
    actor.addEventListener("pointerup", endDrag);
    actor.addEventListener("pointercancel", endDrag);

    window.addEventListener("resize", () => {
      if (!xiaoliHasCustomPos) return;
      const rect = root.getBoundingClientRect();
      const clamped = clampRootToViewport(rect.left, rect.top);
      root.style.left = `${Math.round(clamped.left)}px`;
      root.style.top = `${Math.round(clamped.top)}px`;
    });

    actor.addEventListener("click", () => {
      if (suppressNextClick) return;
      xiaoliLastActivity = Date.now();
      if (state.route.view === "globe") {
        triggerRandomFlight();
      } else if (state.route.view === "album") {
        triggerXiaoliAlbumGuide();
      } else {
        pulseXiaoliHop();
        setXiaoliMode("prance", "idle");
        setXiaoliBubble(`欧亚十八城 ${DATA.photos.length} 帧实拍 + ${DATA.artworks.length} 幅纸上变奏 ✦`, 4200);
      }
    });

    const topBtn = document.getElementById("xiaoliTopBtn");
    const syncXiaoliScrollTopState = () => {
      const canShow =
        !xiaoliTucked &&
        (state.route.view === "album" || state.route.view === "about" || state.route.view === "chromatic") &&
        (window.scrollY || document.documentElement.scrollTop || 0) > 280;
      root.classList.toggle("can-scroll-top", canShow);
    };
    if (topBtn) {
      topBtn.addEventListener("pointerdown", e => e.stopPropagation());
      topBtn.addEventListener("click", e => {
        e.stopPropagation();
        xiaoliLastActivity = Date.now();
        const moverEl = document.getElementById("xiaoliMover");
        if (moverEl) {
          moverEl.classList.remove("is-launching");
          void moverEl.offsetWidth;
          moverEl.classList.add("is-launching");
          setTimeout(() => moverEl.classList.remove("is-launching"), 780);
        }
        setXiaoliMode("hop", "wave");
        setXiaoliBubble("嗖——小七带你一键飞回顶端 ✦", 3000);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }
    window.addEventListener("hashchange", () => setTimeout(syncXiaoliScrollTopState, 80));
    syncXiaoliScrollTopState();

    const mover = document.getElementById("xiaoliMover");
    if (mover) {
      mover.addEventListener("mouseenter", () => {
        ensureXiaoliSpriteLoaded();
        xiaoliHovering = true;
        if (wakeXiaoliIfSleeping("wave")) {
          setXiaoliBubble("醒来啦！点我带你偶遇一帧好片 ✦", 3600);
        } else if (state.route.view === "album") {
          const b = document.getElementById("xiaoliBubble");
          if (b && b.classList.contains("is-quiet")) {
            setXiaoliBubble("点我随机带你偶遇本城一帧好片 ✦", 3600);
          }
        }
      });
      mover.addEventListener("mouseleave", () => {
        xiaoliHovering = false;
      });
    }

    if (tuckBtn) {
      tuckBtn.addEventListener("click", e => {
        e.stopPropagation();
        xiaoliTucked = true;
        root.classList.add("is-tucked");
        try { sessionStorage.setItem("xiaoli_tucked", "1"); } catch (_) {}
      });
    }
    if (wakeBtn) {
      wakeBtn.addEventListener("click", () => {
        xiaoliTucked = false;
        root.classList.remove("is-tucked");
        try { sessionStorage.removeItem("xiaoli_tucked"); } catch (_) {}
        xiaoliLastActivity = Date.now();
        pulseXiaoliHop();
        setXiaoliMode("wave", "idle");
        setXiaoliBubble("小七回来陪你逛展啦 ✦", 3800);
      });
    }

    // Lively scroll reactions inside album pages + live Back-to-Top state sync
    window.addEventListener("scroll", () => {
      syncXiaoliScrollTopState();
      if (state.route.view !== "album" || xiaoliTucked || document.body.classList.contains("modal-open")) return;
      const now = Date.now();
      if (xiaoliMode === "sleep_loop" || xiaoliMode === "sleep_enter") {
        wakeXiaoliIfSleeping("admire");
      } else {
        xiaoliLastActivity = now;
      }
      if (now - xiaoliLastScrollReact < 900) return;
      xiaoliLastScrollReact = now;

      if (now - xiaoliLastArtReact > 22000 && xiaoliMode === "idle") {
        const vh = window.innerHeight || 800;
        const cards = document.querySelectorAll(".art-interlude-card");
        for (let i = 0; i < cards.length; i++) {
          const rect = cards[i].getBoundingClientRect();
          if (rect.top > vh * 0.08 && rect.top < vh * 0.62) {
            xiaoliLastArtReact = now;
            setXiaoliMode("admire", "idle");
            setXiaoliBubble("发现一幅纸上变奏！点击可细看画芯纹理 ✦", 4200);
            break;
          }
        }
      }
    }, { passive: true });
  }

  function onGlobeAlbumLeave() {
    scheduleGlobeReset();
  }

  function renderLandingList() {
    const ul = document.getElementById("globeAlbumList");
    if (!ul) return;
    ul.innerHTML = "";
    let lastRegion = null;
    const regionTitles = { Europe: "EUROPE · 欧洲行纪", China: "CHINA · 华夏行纪", Cosmos: "COSMOS · 苍穹星轨" };

    DATA.albums.forEach(alb => {
      const reg = alb.region || "Europe";
      if (reg !== lastRegion) {
        lastRegion = reg;
        const hdr = document.createElement("li");
        hdr.className = "globe-region-label";
        hdr.textContent = regionTitles[reg] || reg.toUpperCase();
        ul.appendChild(hdr);
      }

      const li = document.createElement("li");
      li.className = "globe-album-item"
        + (alb.status === "upcoming" ? " is-upcoming" : "")
        + (alb.type === "COLLECTION" ? " is-collection" : "");
      li.innerHTML = `
        <a href="#album/${esc(alb.slug)}" data-slug="${esc(alb.slug)}" class="globe-album-link">
          <span>${esc(alb.title)}</span>
          <span class="globe-album-cn">${esc(alb.title_cn)}</span>
          ${alb.status === "upcoming" ? '<span class="soon-tag">Soon</span>' : ""}
        </a>
      `;
      li.addEventListener("mouseenter", () => onGlobeAlbumEnter(alb));
      li.addEventListener("mouseleave", onGlobeAlbumLeave);
      ul.appendChild(li);
    });
    renderMobileGlobeDock(state.mobileDockRegion || "Europe");
  }

  function resetMobileGlobePreview() {
    state.mobileSelectedSlug = null;
    setActiveGlobePolygon(null);
    const prev = document.getElementById("mobileGlobePreview");
    if (prev) {
      prev.classList.add("is-idle");
      prev.innerHTML = `
        <div class="mgd-prev-text">
          <span class="mgd-prev-title">轻点下方城市定位 3D 地球</span>
          <span class="mgd-prev-sub">首次轻点飞跃聚焦预览 &middot; 再点或按右侧按钮进入专辑</span>
        </div>
      `;
    }
    document.querySelectorAll("#mobileGlobeGrid .mgd-chip").forEach(el => el.classList.remove("is-selected"));
  }

  function selectMobileGlobeAlbum(alb, opts) {
    if (!alb) return;
    state.mobileSelectedSlug = alb.slug;
    document.querySelectorAll("#mobileGlobeGrid .mgd-chip").forEach(el => {
      const hit = el.getAttribute("data-mgd-slug") === alb.slug;
      el.classList.toggle("is-selected", hit);
      if (hit && opts && opts.scrollChip) {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });

    const prev = document.getElementById("mobileGlobePreview");
    if (prev) {
      const artPart = alb.art_count ? ` &middot; ${alb.art_count} 纸上变奏` : "";
      const metaText = alb.status === "upcoming"
        ? "Archive Slot Ready"
        : `${esc(alb.date || "")} &middot; ${alb.photo_count} 摄影${artPart}`;
      prev.classList.remove("is-idle");
      prev.innerHTML = `
        <div class="mgd-prev-text">
          <span class="mgd-prev-title">${esc(alb.title)} &middot; ${esc(alb.title_cn)}</span>
          <span class="mgd-prev-sub">${metaText}</span>
        </div>
        <a href="#album/${esc(alb.slug)}" class="mgd-enter-btn">进入专辑 &rarr;</a>
      `;
    }

    focusGlobeOnAlbum(alb, { mobile: true });
    if (alb.slug && alb.status !== "upcoming" && alb.type !== "COLLECTION") {
      ensureAlbumLoaded(alb.slug).catch(() => {});
    }
  }

  function renderMobileGlobeDock(region) {
    state.mobileDockRegion = region === "China" ? "China" : (region === "Cosmos" ? "Cosmos" : "Europe");
    const grid = document.getElementById("mobileGlobeGrid");
    if (!grid) return;
    document.querySelectorAll("[data-mgd-region]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-mgd-region") === state.mobileDockRegion);
    });
    const list = DATA.albums.filter(a => (a.region || "Europe") === state.mobileDockRegion);
    grid.scrollLeft = 0;
    grid.innerHTML = list.map(alb => `
      <a href="#album/${esc(alb.slug)}" data-mgd-slug="${esc(alb.slug)}" class="mgd-chip ${alb.type === "COLLECTION" ? "is-collection" : ""} ${state.mobileSelectedSlug === alb.slug ? "is-selected" : ""}">
        <span>${esc(alb.title)}</span>
        <span class="mgd-chip-cn">${esc(alb.title_cn)}</span>
      </a>
    `).join("");

    // Two-step touch UX: 1st tap flies the 3D Earth & opens the preview CTA; 2nd tap on the same chip enters directly!
    grid.querySelectorAll(".mgd-chip").forEach(chip => {
      chip.addEventListener("click", e => {
        const slug = chip.getAttribute("data-mgd-slug");
        const alb = ALBUM_BY_SLUG[slug];
        if (!alb) return;
        if (state.mobileSelectedSlug !== slug) {
          e.preventDefault();
          selectMobileGlobeAlbum(alb, { scrollChip: false });
        }
      });
    });
  }

  /* ==================== SIDEBAR NAVIGATION ==================== */
  function renderSidebar(activeSlug, activeUtil) {
    const ul = document.getElementById("sidebarAlbumList");
    if (ul) {
      ul.innerHTML = "";
      let lastRegion = null;
      const regionTitles = { Europe: "EUROPE · 欧洲", China: "CHINA · 华夏", Cosmos: "COSMOS · 苍穹" };
      DATA.albums.forEach(alb => {
        const reg = alb.region || "Europe";
        if (reg !== lastRegion) {
          lastRegion = reg;
          const hdr = document.createElement("li");
          hdr.className = "sidebar-region-label";
          hdr.textContent = regionTitles[reg] || reg.toUpperCase();
          ul.appendChild(hdr);
        }
        const li = document.createElement("li");
        li.className = "sidebar-item"
          + (alb.status === "upcoming" ? " is-upcoming" : "")
          + (alb.type === "COLLECTION" ? " is-collection" : "");
        const isAct = activeSlug === alb.slug;
        li.innerHTML = `
          <a href="#album/${esc(alb.slug)}" class="sidebar-link ${isAct ? "is-active" : ""}">
            <span>${esc(alb.title)}</span>
            <span class="sidebar-cn">${esc(alb.title_cn)}</span>
          </a>
        `;
        ul.appendChild(li);
      });
    }

    document.querySelectorAll(".sidebar-utils [data-util]").forEach(el => {
      el.classList.toggle("is-active", el.getAttribute("data-util") === activeUtil);
    });
  }

  /* ==================== PURE GEOMETRIC HERALDIC CROSS SVGS (10 CANONICAL FORMS) ==================== */
  const PURE_CROSS_SVGS = {
    cross_latin: `<svg viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M24 6v36M13 18h22" stroke="#b91c1c" stroke-width="2.6" stroke-linecap="square"/><path d="M16 42h16v4H16Z" opacity="0.75"/><path d="M10 46h28v5H10Z" opacity="0.5"/></svg>`,
    cross_greek: `<svg viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M24 8v22M13 19h22" stroke="#b91c1c" stroke-width="2.6" stroke-linecap="square"/><path d="M12 37c0-7 24-7 24 0" opacity="0.7"/><path d="M8 50c0-10 32-10 32 0H8Z" opacity="0.5"/><path d="M16 37v13M24 34v16M32 37v13" opacity="0.35"/></svg>`,
    cross_bottony: `<svg viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M24 12v32M11 24h26" stroke="#b91c1c" stroke-width="2.4"/><circle cx="24" cy="8.5" r="2.6" fill="#b91c1c" stroke="none"/><circle cx="21" cy="10.5" r="2" fill="#b91c1c" stroke="none"/><circle cx="27" cy="10.5" r="2" fill="#b91c1c" stroke="none"/><circle cx="8" cy="24" r="2.4" fill="#b91c1c" stroke="none"/><circle cx="10" cy="21.5" r="1.8" fill="#b91c1c" stroke="none"/><circle cx="10" cy="26.5" r="1.8" fill="#b91c1c" stroke="none"/><circle cx="40" cy="24" r="2.4" fill="#b91c1c" stroke="none"/><circle cx="38" cy="21.5" r="1.8" fill="#b91c1c" stroke="none"/><circle cx="38" cy="26.5" r="1.8" fill="#b91c1c" stroke="none"/><rect x="14" y="45" width="20" height="6" rx="1" opacity="0.65"/></svg>`,
    cross_flory: `<svg viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M24 8v34M12 20h24" stroke="#b91c1c" stroke-width="2.3"/><path d="M24 6c-2 2-3 4-3 5h6c0-1-1-3-3-5ZM9 20c2-2 4-3 5-3v6c-1 0-3-1-5-3ZM39 20c-2-2-4-3-5-3v6c1 0 3-1 5-3Z" fill="#b91c1c" stroke="none"/><path d="M16 28c-4 0-5 5-2 7M32 28c4 0 5 5 2 7" opacity="0.75"/><path d="M10 49c0-9 28-9 28 0H10Z" opacity="0.55"/></svg>`,
    cross_maltese: `<svg viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M24 27L16 10l8 4 8-4-8 17Zm0 0l17-8-4 8 4 8-17-8Zm0 0l8 17-8-4-8 4 8-17Zm0 0L7 35l4-8-4-8 17 8Z" fill="rgba(185,28,28,0.16)" stroke="#b91c1c" stroke-width="1.8" stroke-linejoin="round"/><circle cx="24" cy="27" r="2.2" fill="#b91c1c" stroke="none"/><path d="M12 50h24" opacity="0.45"/></svg>`,
    cross_celtic: `<svg viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="24" cy="21" r="10.5" stroke="#b91c1c" stroke-width="1.8" opacity="0.88"/><path d="M24 6v40M10 21h28" stroke="#b91c1c" stroke-width="2.6" stroke-linecap="square"/><circle cx="24" cy="21" r="2.2" fill="currentColor" opacity="0.5"/><path d="M14 46h20v5H14Z" opacity="0.55"/></svg>`,
    cross_patriarchal: `<svg viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M24 6v40" stroke="#b91c1c" stroke-width="2.5"/><path d="M16 14h16" stroke="#b91c1c" stroke-width="2.4"/><path d="M11 25h26" stroke="#b91c1c" stroke-width="2.6"/><path d="M14 46h20v5H14Z" opacity="0.6"/></svg>`,
    cross_lorraine: `<svg viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M24 6v40" stroke="#b91c1c" stroke-width="2.5"/><path d="M15 16h18" stroke="#b91c1c" stroke-width="2.4"/><path d="M12 29h24" stroke="#b91c1c" stroke-width="2.6"/><path d="M16 46c2-3 6-4 8-4s6 1 8 4H16Z" opacity="0.65"/><path d="M11 50h26" opacity="0.45"/></svg>`,
    cross_orthodox: `<svg viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M24 5v36" stroke="#b91c1c" stroke-width="2.4"/><path d="M17 11h14" stroke="#b91c1c" stroke-width="2.2"/><path d="M11 20h26" stroke="#b91c1c" stroke-width="2.6"/><path d="M15 34l18-5" stroke="#b91c1c" stroke-width="2.3"/><path d="M12 49c0-9 12-12 12-12s12 3 12 12H12Z" opacity="0.55"/></svg>`,
    cross_papal: `<svg viewBox="0 0 48 58" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M24 5v41" stroke="#b91c1c" stroke-width="2.4"/><path d="M18 11h12" stroke="#b91c1c" stroke-width="2.1"/><path d="M14 19h20" stroke="#b91c1c" stroke-width="2.3"/><path d="M10 28h28" stroke="#b91c1c" stroke-width="2.6"/><path d="M14 46h20v5H14Z" opacity="0.6"/></svg>`,
  };

  function renderEmblemGraphic(key, altName) {
    if (PURE_CROSS_SVGS[key]) {
      return { html: PURE_CROSS_SVGS[key], isArt: false };
    }
    if (key) {
      return {
        html: `<img class="sp-emblem-img" src="assets/emblems/${esc(key)}.webp" alt="${esc(altName || key)}" loading="lazy" decoding="async" />`,
        isArt: true,
      };
    }
    return { html: PURE_CROSS_SVGS.cross_latin, isArt: false };
  }

  function renderSpecimenCard(spec) {
    const hasTabs = spec.tabs && spec.tabs.length > 1;
    const tabsHtml = hasTabs ? `
      <div class="sp-tabs" role="tablist" aria-label="分类筛选">
        ${spec.tabs.map((t, idx) => `
          <button type="button" class="sp-tab-btn ${idx === 0 ? "is-active" : ""}" data-sp-tab="${esc(t.id)}" role="tab" aria-selected="${idx === 0 ? "true" : "false"}">${esc(t.label)}</button>
        `).join("")}
      </div>
    ` : "";

    let gridHtml = "";
    if (spec.items && spec.items.length) {
      const colsCls = spec.items.length === 3 ? "sp-grid-3" : "sp-grid-4";
      gridHtml = `<div class="sp-grid ${colsCls}">` + spec.items.map(it => {
        const ph = it.photo_id ? PHOTO_BY_ID[it.photo_id] : null;
        const emb = renderEmblemGraphic(it.svg, it.name);
        const boxCls = emb.isArt ? "sp-svg-box is-emblem" : "sp-svg-box";
        const tagText = it.tag || it.height || "";
        const jumpAttr = ph ? `data-jump-photo="${esc(it.photo_id)}" title="点击定位至实拍照片"` : "";
        const clickCls = ph ? "is-clickable" : "is-encyclopedic";
        const visualHtml = ph ? `
          <div class="sp-visual-pair ${emb.isArt ? "has-emblem" : ""}">
            <div class="${boxCls}">${emb.html}</div>
            <div class="sp-photo-mini">
              <img src="${esc(ph.thumb_rel || ph.web_rel)}" alt="${esc(it.name)}" loading="lazy" decoding="async" onerror="window.__retryImg(this, '${esc(ph.web_rel)}')" />
              <span class="sp-photo-jump">实拍 &#8599;</span>
            </div>
          </div>
        ` : `
          <div class="sp-visual-pair is-blueprint-only">
            <div class="${boxCls} is-wide">${emb.html}</div>
            <div class="sp-enc-meta">
              <span class="sp-enc-pill">&#10022; 谱系图鉴</span>
              <span class="sp-enc-sub">结构形态补全</span>
            </div>
          </div>
        `;
        return `
          <div class="sp-item ${clickCls}" data-sp-group="${esc(it.group || "all")}" ${jumpAttr}>
            ${it.badge ? `<div class="sp-item-badge">${esc(it.badge)}</div>` : ""}
            ${visualHtml}
            <div class="sp-item-head">
              <span class="sp-item-name">${esc(it.name)}</span>
              ${tagText ? `<span class="sp-item-tag">${esc(tagText)}</span>` : ""}
            </div>
            ${it.place ? `<div class="sp-item-place">${esc(it.place)}</div>` : ""}
            <p class="sp-item-note">${esc(it.note)}</p>
          </div>
        `;
      }).join("") + `</div>`;
    }

    let barsHtml = "";
    if (spec.bars && spec.bars.length) {
      const onlyCls = !(spec.items && spec.items.length) ? "is-only" : "";
      barsHtml = `
        <div class="sp-bars-wrap ${onlyCls}">
          ${spec.bars_title ? `<div class="sp-bars-title">${esc(spec.bars_title)}</div>` : ""}
          <div class="sp-bar-list">
            ${spec.bars.map(b => {
              const ph = b.photo_id ? PHOTO_BY_ID[b.photo_id] : null;
              return `
                <div class="sp-bar-row ${ph ? "is-clickable" : ""}" ${ph ? `data-jump-photo="${esc(b.photo_id)}" title="点击定位至对应实拍照片"` : ""}>
                  ${ph ? `<img class="sp-bar-thumb" src="${esc(ph.thumb_rel || ph.web_rel)}" alt="${esc(b.label)}" loading="lazy" decoding="async" onerror="window.__retryImg(this, '${esc(ph.web_rel)}')" />` : `<div class="sp-bar-dot"></div>`}
                  <div>
                    <div class="sp-bar-meta">
                      <span class="sp-bar-lbl">${esc(b.label)}</span>
                      <span class="sp-bar-val">${esc(b.value)}</span>
                    </div>
                    <div class="sp-bar-track">
                      <div class="sp-bar-fill" style="width:${Number(b.pct) || 50}%;background:${esc(b.color || "#b91c1c")};"></div>
                    </div>
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </div>
      `;
    }

    return `
      <aside class="specimen-card" id="spec-${esc(spec.id)}">
        <div class="sp-folio-top">
          <span class="sp-kicker">${esc(spec.kicker)}</span>
          ${spec.edition ? `<span class="sp-edition-stamp">${esc(spec.edition)}</span>` : ""}
        </div>
        <h3 class="sp-title">${esc(spec.title)}</h3>
        ${spec.subtitle ? `<p class="sp-sub">${esc(spec.subtitle)}</p>` : ""}
        ${tabsHtml}
        ${gridHtml}
        ${barsHtml}
        ${spec.stat_banner ? `<div class="sp-stat-banner"><span class="sp-banner-mark">&#10022; 策展笔记</span>${esc(spec.stat_banner)}</div>` : ""}
      </aside>
    `;
  }

  /* ==================== REAL LEAFLET COMIC-STICKER MAP & LANDMARK CAPSULES ==================== */
  function makeComicStickerIcon(spot, isActive) {
    const shortName = spot.name.split("与")[0].split("·")[0].split("（")[0].trim();
    const extCls = spot.unphotographed ? "is-extended" : "";
    return window.L.divIcon({
      className: "",
      html: `
        <div class="comic-pin-wrap ${extCls} ${isActive ? "is-active" : ""}" data-spot-pin="${esc(spot.id)}">
          <div class="comic-pin-card">
            <img src="assets/stickers/${esc(spot.id)}.webp" alt="${esc(spot.name)}" loading="lazy" decoding="async" onerror="window.__retryImg(this)" />
          </div>
          <span class="comic-pin-label">${esc(spot.num)} ${esc(shortName)}</span>
          <span class="comic-pin-tip"></span>
        </div>
      `,
      iconSize: [0, 0],
      iconAnchor: [0, 0]
    });
  }

  function renderSpotDetailCard(spot) {
    const detail = document.getElementById("jaSpotDetail");
    if (!detail || !spot) return;
    const isExt = !!spot.unphotographed;
    const matchedPhotos = (spot.photo_ids || []).map(id => PHOTO_BY_ID[id]).filter(Boolean);
    const isFiltering = state.spotFilterId === spot.id;

    const stripHtml = matchedPhotos.slice(0, 12).map(p => `
      <div class="ja-mini-ph" data-jump-photo="${esc(p.id)}" title="${esc(p.title)} · ${esc(p.cn)}">
        <img src="${esc(p.thumb_rel || p.web_rel)}" alt="${esc(p.title)}" loading="lazy" decoding="async" onerror="window.__retryImg(this, '${esc(p.web_rel)}')" />
      </div>
    `).join("");

    const actionsHtml = isExt ? `
      <div class="ja-spot-actions">
        ${spot.drawer_id && DATA.photo_notes[spot.drawer_id] ? `<button type="button" class="ja-btn primary" data-open-drawer="${esc(spot.drawer_id)}">&#10022; 查阅维基百科深度档案</button>` : ""}
        <span class="ja-ext-pill">延伸城市志 · 暂未入镜（已加入手账路线）</span>
      </div>
    ` : `
      <div class="ja-spot-actions">
        <button type="button" class="ja-btn primary" data-jump-photo="${esc(spot.primary_photo)}">定位至下方实拍 &darr;</button>
        <button type="button" class="ja-btn ${isFiltering ? "accent" : ""}" data-filter-spot="${esc(spot.id)}">
          ${isFiltering ? `正在筛选此景点 (${matchedPhotos.length} 帧) &times;` : `仅看此景点照片 (${matchedPhotos.length} 帧)`}
        </button>
        ${spot.drawer_id && DATA.photo_notes[spot.drawer_id] ? `<button type="button" class="ja-btn" data-open-drawer="${esc(spot.drawer_id)}">&#10022; 深度博物档案</button>` : ""}
      </div>
    `;

    detail.innerHTML = `
      <img class="ja-spot-stamp" src="assets/stickers/${esc(spot.id)}.webp" alt="${esc(spot.name)}" loading="lazy" decoding="async" onerror="window.__retryImg(this)" />
      <div>
        <div class="ja-spot-top">
          <div>
            <span class="ja-spot-name">${esc(spot.num)} · ${esc(spot.name)}</span>
            <span class="ja-spot-en">${esc(spot.en)}</span>
          </div>
          <span style="font-family:var(--font-mono);font-size:0.71rem;color:var(--subtle);">${Math.abs(spot.lat).toFixed(4)}°${spot.lat >= 0 ? "N" : "S"}, ${Math.abs(spot.lon).toFixed(4)}°${spot.lon >= 0 ? "E" : "W"}</span>
        </div>
        <div class="ja-spot-fact">${esc(spot.fact)}</div>
        <p class="ja-spot-bio">${esc(spot.bio)}</p>
        ${stripHtml ? `<div class="ja-spot-photos">${stripHtml}</div>` : ""}
        ${actionsHtml}
      </div>
    `;
  }

  function selectJournalSpot(albumSlug, spotId, flyMap) {
    const smap = DATA.sketch_maps && DATA.sketch_maps[albumSlug];
    if (!smap) return;
    const spot = smap.spots.find(s => s.id === spotId) || smap.spots[0];
    if (!spot) return;
    state.activeSpotId = spot.id;

    // Update capsules active state
    document.querySelectorAll("#albumJournalBox [data-select-spot]").forEach(btn => {
      btn.classList.toggle("is-active", btn.getAttribute("data-select-spot") === spot.id);
    });

    // Refresh comic marker icons on real Leaflet map so active pin pops to front
    smap.spots.forEach(s => {
      const mk = journalMarkersById[s.id];
      if (mk) {
        mk.setIcon(makeComicStickerIcon(s, s.id === spot.id));
        mk.setZIndexOffset(s.id === spot.id ? 600 : 100);
      }
    });

    if (flyMap && journalMap) {
      const zoomBySlug = {
        seville: 16,
        porto: 15,
        munich: 14.5,
        romania: 14.5,
        paris: 13.5,
        airshow: 14,
        longxi: 15,
        ningbo: 13.5,
        shanghai: 13,
        wuhan: 12.5,
        luoyang: 12,
        changchun: 11.5,
        cosmos: 11.5,
        fuyuan: 10.5,
        beijing: 10.5,
        shanxi: 10,
        mohe: 9.5,
        yanbian: 9.5,
      };
      const targetZoom = zoomBySlug[albumSlug] || 13;
      journalMap.flyTo(toMapLatLng(spot.lat, spot.lon, journalUseGcj02), Math.max(journalMap.getZoom(), targetZoom), { duration: 0.75 });
    }

    renderSpotDetailCard(spot);
    if (flyMap && typeof reactXiaoliToSpot === "function") reactXiaoliToSpot(spot);
  }

  function applyJournalBasemap(style) {
    state.journalStyle = style;
    const stage = document.getElementById("jaMapStage");
    if (stage) {
      stage.classList.toggle("style-paper", style === "paper");
      stage.classList.toggle("style-vivid", style !== "paper");
    }
    document.querySelectorAll("#albumJournalBox [data-jstyle]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-jstyle") === style);
    });
    if (journalMap && journalTileLayer) {
      journalMap.removeLayer(journalTileLayer);
      const tileType = style === "satellite" ? "satellite" : "streets";
      journalTileLayer = createBasemapLayer(tileType, journalUseGcj02 ? "china" : "global").addTo(journalMap);
    }
  }

  function renderAlbumJournalAtlas(album) {
    const box = document.getElementById("albumJournalBox");
    if (!box) return;
    const smap = DATA.sketch_maps && DATA.sketch_maps[album.slug];
    if (!smap || album.status === "upcoming") {
      box.hidden = true;
      return;
    }

    box.hidden = false;
    const noMap = !!smap.no_map;
    box.classList.toggle("is-no-map", noMap);
    const needRebuildDom =
      journalLastSlug !== album.slug ||
      (!noMap && (!document.getElementById("albumJournalLeaflet") || (!journalMap && !!window.L))) ||
      (noMap && !document.getElementById("jaSpotDetail"));
    if (needRebuildDom) {
      if (journalMap) {
        journalMap.remove();
        journalMap = null;
        journalTileLayer = null;
        journalMarkersLayer = null;
      }
      journalMarkersById = Object.create(null);
      journalLastSlug = album.slug;
      state.activeSpotId = smap.spots[0] ? smap.spots[0].id : null;
      state.spotFilterId = null;

      const capsulesHtml = smap.spots.map((s, idx) => {
        const isExt = !!s.unphotographed;
        const cnt = (s.photo_ids || []).filter(id => PHOTO_BY_ID[id]).length;
        return `
          <button type="button" class="spot-capsule ${isExt ? "is-extended" : ""} ${idx === 0 ? "is-active" : ""}" data-select-spot="${esc(s.id)}">
            <img class="spot-cap-thumb" src="assets/stickers/${esc(s.id)}.webp" alt="${esc(s.name)}" loading="lazy" decoding="async" onerror="window.__retryImg(this)" />
            <span>${esc(s.name)}</span>
            ${isExt ? `<span class="spot-cap-ext">城市志</span>` : `<span class="spot-cap-cnt">${cnt}</span>`}
          </button>
        `;
      }).join("");

      const toolsHtml = noMap ? "" : `
          <div class="ja-tools">
            <button type="button" class="chip-btn ${state.journalStyle === "paper" ? "active" : ""}" data-jstyle="paper">手账暖纸</button>
            <button type="button" class="chip-btn ${state.journalStyle === "vivid" ? "active" : ""}" data-jstyle="vivid">高清街景</button>
            <button type="button" class="chip-btn ${state.journalStyle === "satellite" ? "active" : ""}" data-jstyle="satellite">实景卫星</button>
            <button type="button" class="chip-btn" id="jaFitAllBtn">全景复位</button>
          </div>
      `;
      const mapStageHtml = noMap ? "" : `
        <div id="jaMapStage" class="ja-map-stage ${state.journalStyle === "paper" ? "style-paper" : "style-vivid"}">
          <div id="albumJournalLeaflet" class="ja-leaflet-canvas"></div>
          <button type="button" id="jaTouchUnlockBtn" class="ja-touch-toggle" aria-pressed="false">&#128275; 解锁地图拖动</button>
        </div>
      `;

      box.innerHTML = `
        <div class="ja-header">
          <div class="ja-title-wrap">
            <div class="ja-title">${esc(smap.title)}</div>
            ${smap.subtitle ? `<div class="ja-sub">${esc(smap.subtitle)}</div>` : ""}
          </div>
          ${toolsHtml}
        </div>
        <div class="ja-capsules">${capsulesHtml}</div>
        ${mapStageHtml}
        <div id="jaSpotDetail" class="ja-spot-detail"></div>
      `;

      // Initialize real zoomable Leaflet map with mouse-wheel zoom & comic watercolor stamp icons!
      const mapEl = !noMap ? document.getElementById("albumJournalLeaflet") : null;
      if (mapEl && !window.L) {
        mapEl.innerHTML = '<div class="async-view-loading"><span>正在按需载入手账交互地图…</span></div>';
        const targetSlug = album.slug;
        ensureLeafletLoaded()
          .then(() => {
            if (state.route.view === "album" && (state.route.slug === targetSlug || (!state.route.slug && targetSlug === DATA.albums[0].slug))) {
              renderAlbumJournalAtlas(album);
            }
          })
          .catch(() => {
            if (mapEl) mapEl.innerHTML = '<div class="async-view-loading"><span>地图脚本加载受阻</span><button type="button" class="async-retry-btn" id="jaRetryLeaflet">重试加载地图</button></div>';
            const rb = document.getElementById("jaRetryLeaflet");
            if (rb) rb.addEventListener("click", () => { leafletPromise = null; renderAlbumJournalAtlas(album); });
          });
      }
      if (mapEl && window.L) {
        const isCoarseTouchOnly = Boolean(
          window.matchMedia && window.matchMedia("(hover: none) and (pointer: coarse)").matches
        );
        journalMap = window.L.map(mapEl, {
          scrollWheelZoom: !isCoarseTouchOnly,
          dragging: !isCoarseTouchOnly,
          tap: false,
          wheelPxPerZoomLevel: 90,
          zoomSnap: 0.25
        });
        // Guarantee desktop mouse/trackpad ALWAYS drags smoothly (including narrow split-screen windows & hybrid touch laptops)
        mapEl.addEventListener("pointerdown", e => {
          if (e.pointerType === "mouse" && journalMap) {
            if (journalMap.dragging && !journalMap.dragging.enabled()) journalMap.dragging.enable();
            if (journalMap.scrollWheelZoom && !journalMap.scrollWheelZoom.enabled()) journalMap.scrollWheelZoom.enable();
          }
        }, { capture: true });
        const unlockBtn = document.getElementById("jaTouchUnlockBtn");
        if (unlockBtn) {
          unlockBtn.addEventListener("click", () => {
            if (!journalMap) return;
            const unlocked = unlockBtn.classList.toggle("is-unlocked");
            unlockBtn.setAttribute("aria-pressed", String(unlocked));
            if (unlocked) {
              journalMap.dragging.enable();
              unlockBtn.innerHTML = "&#128274; 锁定页面滚动";
            } else {
              journalMap.dragging.disable();
              unlockBtn.innerHTML = "&#128275; 解锁地图拖动";
            }
          });
        }
        journalUseGcj02 = isChinaSketchMap(smap);
        const tileType = state.journalStyle === "satellite" ? "satellite" : "streets";
        journalTileLayer = createBasemapLayer(tileType, journalUseGcj02 ? "china" : "global").addTo(journalMap);
        journalMarkersLayer = window.L.layerGroup().addTo(journalMap);

        // Draw delicate dashed sketchbook walking path connecting the PHOTOGRAPHED GPS landmarks
        const walkSpots = smap.spots.filter(s => !s.unphotographed);
        const walkLatLngs = walkSpots.map(s => toMapLatLng(s.lat, s.lon, journalUseGcj02));
        if (walkLatLngs.length >= 2) {
          window.L.polyline(walkLatLngs, {
            color: "#c2410c",
            weight: 2.2,
            opacity: 0.58,
            dashArray: "6 7"
          }).addTo(journalMarkersLayer);
        }

        // Add die-cut watercolor comic stamp markers at each landmark's REAL GPS coordinates!
        smap.spots.forEach((s, idx) => {
          const mk = window.L.marker(toMapLatLng(s.lat, s.lon, journalUseGcj02), {
            icon: makeComicStickerIcon(s, idx === 0),
            zIndexOffset: idx === 0 ? 600 : (s.unphotographed ? 60 : 120)
          });
          mk.on("click", () => selectJournalSpot(album.slug, s.id, true));
          mk.addTo(journalMarkersLayer);
          journalMarkersById[s.id] = mk;
        });

        const allLatLngs = smap.spots.map(s => toMapLatLng(s.lat, s.lon, journalUseGcj02));
        const fitOpts = { paddingTopLeft: [54, 78], paddingBottomRight: [54, 24], maxZoom: 16.5, animate: false };
        const fitAll = () => {
          if (!journalMap) return;
          journalMap.invalidateSize();
          journalMap.fitBounds(window.L.latLngBounds(allLatLngs), fitOpts);
        };
        setTimeout(fitAll, 110);
        const fitBtn = document.getElementById("jaFitAllBtn");
        if (fitBtn) fitBtn.addEventListener("click", () => {
          journalMap.fitBounds(window.L.latLngBounds(allLatLngs), { ...fitOpts, animate: true });
        });
      }

      if (smap.spots[0]) renderSpotDetailCard(smap.spots[0]);
    } else if (journalMap) {
      setTimeout(() => journalMap.invalidateSize(), 80);
      const curSpot = smap.spots.find(s => s.id === state.activeSpotId) || smap.spots[0];
      if (curSpot) renderSpotDetailCard(curSpot);
    }
  }

  function jumpToPhotoWithSpotlight(photoId) {
    const p = PHOTO_BY_ID[photoId];
    if (!p) return;

    // If photo belongs to another chapter while viewing a single city album, jump there!
    const curSlug = state.route.slug;
    const isCollection = curSlug === "europe-2026" || curSlug === "china";
    if (state.route.view !== "album" || (!isCollection && curSlug !== p.ch)) {
      state.albumMode = "editorial";
      state.mediumFilter = "all";
      state.spotFilterId = null;
      location.hash = `#album/${p.ch}`;
      setTimeout(() => jumpToPhotoWithSpotlight(photoId), 260);
      return;
    }

    let needRerender = false;
    if (state.albumMode === "map") {
      state.albumMode = "editorial";
      needRerender = true;
    }
    if (state.mediumFilter === "art") {
      state.mediumFilter = "all";
      needRerender = true;
    }
    if (state.spotFilterId) {
      const smap = DATA.sketch_maps && DATA.sketch_maps[curSlug];
      const sp = smap && smap.spots.find(s => s.id === state.spotFilterId);
      if (sp && !(sp.photo_ids || []).includes(photoId)) {
        state.spotFilterId = null;
        needRerender = true;
      }
    }
    if (needRerender) renderAlbumView(curSlug);

    setTimeout(() => {
      const el = document.getElementById(`plate-${photoId}`) || document.querySelector(`[data-photo-id="${photoId}"]`);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("is-spotlight");
      void el.offsetWidth;
      el.classList.add("is-spotlight");
      setTimeout(() => el.classList.remove("is-spotlight"), 3600);
    }, 60);
  }

  function jumpToPlateWithSpotlight(itemId, kind) {
    if (kind !== "art") {
      jumpToPhotoWithSpotlight(itemId);
      return;
    }
    const curSlug = state.route.slug;
    let needRerender = false;
    if (state.albumMode === "map") {
      state.albumMode = "editorial";
      needRerender = true;
    }
    if (state.mediumFilter === "photo") {
      state.mediumFilter = "all";
      needRerender = true;
    }
    if (state.spotFilterId) {
      state.spotFilterId = null;
      needRerender = true;
    }
    if (needRerender) renderAlbumView(curSlug);
    setTimeout(() => {
      const el = document.getElementById(`plate-${itemId}`);
      if (!el) return;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.remove("is-spotlight");
      void el.offsetWidth;
      el.classList.add("is-spotlight");
      setTimeout(() => el.classList.remove("is-spotlight"), 3600);
    }, 60);
  }

  /* ==================== ALBUM SEQUENCE (INTERWOVEN ART EDITIONS & VISUAL SPECIMENS!) ==================== */
  function buildAlbumSequence(album, mediumFilter) {
    let chapterSlugs;
    if (album.type === "COLLECTION") {
      chapterSlugs = album.slug === "china"
        ? ["fuyuan", "mohe", "yanbian", "changchun", "beijing", "shanxi", "luoyang", "longxi", "wuhan", "shanghai", "ningbo"]
        : ["paris", "seville", "porto", "airshow", "munich", "romania"];
    } else {
      chapterSlugs = [album.slug];
    }

    let allowedPhotoIds = null;
    if (state.spotFilterId && DATA.sketch_maps && DATA.sketch_maps[album.slug]) {
      const sp = DATA.sketch_maps[album.slug].spots.find(s => s.id === state.spotFilterId);
      if (sp) allowedPhotoIds = new Set(sp.photo_ids || []);
    }

    const seq = [];
    chapterSlugs.forEach(chSlug => {
      const chAlb = ALBUM_BY_SLUG[chSlug];
      if (album.type === "COLLECTION" && chAlb) {
        seq.push({ kind: "chapter_banner", album: chAlb });
      }
      const chPhotos = DATA.photos.filter(p => p.ch === chSlug && (!allowedPhotoIds || allowedPhotoIds.has(p.id)));
      chPhotos.forEach(p => {
        if (mediumFilter !== "art") {
          seq.push({ kind: "photo", data: p });
        }
        const artIds = DATA.art_insert_after[p.id] || [];
        if (mediumFilter !== "photo" && artIds.length) {
          artIds.forEach(aid => {
            if (ART_BY_ID[aid]) {
              seq.push({ kind: "art", data: ART_BY_ID[aid], sourcePhotoId: p.id });
            }
          });
        }
        const specId = DATA.specimen_insert_after && DATA.specimen_insert_after[p.id];
        if (!allowedPhotoIds && mediumFilter === "all" && specId && DATA.specimens && DATA.specimens[specId]) {
          seq.push({ kind: "specimen", data: DATA.specimens[specId] });
        }
      });
    });
    return seq;
  }

  function renderMagOverlay(p) {
    if (p.cn_overlay) {
      const ov = p.cn_overlay;
      const z = ov.zone || "v-tr";
      const tone = ov.tone === "dark" ? "dark" : "light";
      const corner = z.replace("v-", "");
      const scrim = `<div class="mag-scrim scrim-${tone}-${corner}"></div>`;
      const lines = String(ov.verse || "")
        .split(/[，。；！？\n]+/)
        .map(s => s.trim())
        .filter(Boolean);
      const linesHtml = lines.map(l => `<div class="cn-line">${esc(l)}</div>`).join("");
      return `${scrim}
        <div class="cn-ov zone-${esc(z)} tone-${tone}">
          <div class="cn-verse-wrap">${linesHtml}</div>
          <div class="cn-colophon-wrap">
            ${ov.colophon ? `<div class="cn-colophon">${esc(ov.colophon)}</div>` : ""}
            ${ov.seal ? `<div class="cn-seal">${esc(ov.seal)}</div>` : ""}
          </div>
        </div>`;
    }
    const ov = p.mag_overlay;
    if (!ov) return "";
    const z = ov.zone || "bl";
    const tone = ov.tone === "dark" ? "dark" : "light";
    const isVert = z.startsWith("v-");
    const corner = z.replace("v-", "");
    const scrim = `<div class="mag-scrim scrim-${tone}-${corner}"></div>`;
    if (isVert) {
      return `${scrim}
        <div class="mag-ov zone-${esc(z)} tone-${tone}">
          <div class="mag-vert">
            <div class="mv-t">${esc(p.cn)}</div>
            <div class="mv-v">${esc(ov.verse)}</div>
          </div>
        </div>`;
    }
    return `${scrim}
      <div class="mag-ov zone-${esc(z)} tone-${tone}">
        <div class="mag-en">${esc(p.title)}</div>
        <div class="mag-rule"></div>
        <div class="mag-verse">${esc(ov.verse)}</div>
      </div>`;
  }

  function resolveNoteEntry(photoId) {
    if (DATA.photo_notes[photoId]) {
      return { note: DATA.photo_notes[photoId], noteKey: photoId, isAssoc: false };
    }
    const refKey = DATA.photo_note_ref && DATA.photo_note_ref[photoId];
    if (refKey && DATA.photo_notes[refKey]) {
      return { note: DATA.photo_notes[refKey], noteKey: refKey, isAssoc: true };
    }
    return null;
  }

  function renderPhotoFigure(p, extraCls, lbIdx) {
    const resolved = resolveNoteEntry(p.id);
    const note = resolved ? resolved.note : null;
    const isAssoc = resolved ? resolved.isAssoc : false;
    const sups = (resolved && DATA.supplemental[resolved.noteKey]) || DATA.supplemental[p.id] || [];
    const ovHtml = renderMagOverlay(p);
    const archiveBtn = note ? `
      <button type="button" class="archive-pill-btn ${isAssoc ? "is-assoc" : ""}" data-open-drawer="${esc(p.id)}">
        <span>&#10022; ${esc(note.pill || "深度档案")}</span>
        ${!isAssoc && sups.length ? `<span class="sup-badge">+${sups.length} 视角</span>` : ""}
      </button>` : "";

    const imgLoadAttr = lbIdx >= 3 ? 'loading="lazy" decoding="async"' : 'decoding="async" fetchpriority="high"';
    return `
      <figure class="plate-fig ${extraCls}" id="plate-${esc(p.id)}">
        <div class="plate-stage" data-lb-idx="${lbIdx}">
          <img src="${esc(p.web_rel)}" alt="${esc(p.title)} — ${esc(p.cn)}" ${imgLoadAttr} width="${p.final_w}" height="${p.final_h}" onerror="window.__retryImg(this)" />
          ${ovHtml}
        </div>
        <figcaption class="plate-caption">
          <div class="cap-head">
            <div class="cap-title-group">
              <span class="cap-en">${esc(p.title)}</span>
              <span class="cap-cn">${esc(p.cn)}</span>
            </div>
            ${archiveBtn}
          </div>
          <p class="cap-note">${esc(p.note)}</p>
          <div class="cap-foot">
            <span class="cap-exif">${esc(p.exif_str)} &middot; ${esc(p.filter_label)}</span>
            ${p.cn_overlay && p.cn_overlay.citation ? `<span class="cap-cite">引诗：${esc(p.cn_overlay.citation)}</span>` : ""}
          </div>
        </figcaption>
      </figure>
    `;
  }

  function renderArtInterlude(art, lbIdx) {
    const aid = String(art.id || "");
    const isCnAbs = aid.startsWith("ca");
    const isCnScroll = aid.startsWith("c") && !isCnAbs;
    const kindLabels = {
      graphite: "纸上变奏 · 塞维利亚风手绘铅笔明信片 · GRAPHITE POSTCARD",
      zine: isCnScroll
        ? "纸上变奏 · 美术馆级棉纸标本 / 铂钯凹版 / 铜版蚀刻 · ARCHIVAL MUSEUM PLATE"
        : "纸上变奏 · 极简纸质志 / 普鲁士蓝晒 / 靛金蚀刻 · ARCHIVAL ZINE PLATE",
      abstract: isCnAbs
        ? "空间抽象间奏 · 当代宣纸水墨双联 · SPATIAL MEMORY DIPTYCH"
        : "空间抽象间奏 · SPATIAL MEMORY DIPTYCH"
    };
    const isLand = art.aspect === "landscape";
    const poemBlockHtml = art.poem ? `
      <blockquote class="art-poem-box">
        <div class="art-poem-line">「${esc(art.poem)}」</div>
        ${art.citation ? `<div class="art-poem-cite">—— ${esc(art.citation)}</div>` : ""}
      </blockquote>
    ` : (art.citation ? `<div class="art-citation">传世题诗出处 &middot; ${esc(art.citation)}</div>` : "");
    const artLoadAttr = lbIdx >= 3 ? 'loading="lazy" decoding="async"' : 'decoding="async"';
    return `
      <article class="art-interlude-card kind-${esc(art.kind)} ${isLand ? "is-landscape" : ""}" id="plate-${esc(art.id)}">
        <div class="art-mat" data-lb-idx="${lbIdx}">
          <img src="${esc(art.web_rel)}" alt="${esc(art.title)} — ${esc(art.cn)}" ${artLoadAttr} width="${art.w || 1200}" height="${art.h || 1600}" onerror="window.__retryImg(this)" />
        </div>
        <div class="art-info">
          <div class="art-kicker">${esc(kindLabels[art.kind] || "PAPER EDITION")}</div>
          <h3 class="art-title">${esc(art.title)}</h3>
          <div class="art-cn">${esc(art.cn)}</div>
          ${poemBlockHtml}
          <p class="art-note">${esc(art.note)}</p>
        </div>
      </article>
    `;
  }

  function renderAlbumHeader(album) {
    const box = document.getElementById("albumHeaderCard");
    if (!box) return;

    const pills = [];
    pills.push(`<span class="tag-chip">${esc(album.date)}</span>`);
    (album.locations || []).forEach(loc => {
      pills.push(`<span class="tag-chip">${esc(loc.name)}</span>`);
    });
    if (album.status === "published") {
      pills.push(`<span class="tag-chip">${album.photo_count} 摄影 + ${album.art_count} 纸上变奏</span>`);
    } else {
      pills.push(`<span class="tag-chip">Coming Soon · 槽位已就绪</span>`);
    }

    let dossierHtml = "";
    if (album.dossier) {
      const dos = album.dossier;
      const toggleLabel = dos.toggle_label || `${dos.tag || "深度风物夹页"} · ${dos.title || ""}`;
      const metricsHtml = (dos.metrics || []).map(([k, v]) => `
        <div class="dm-cell">
          <div class="dm-k">${esc(k)}</div>
          <div class="dm-v">${esc(v)}</div>
        </div>
      `).join("");
      const cardsHtml = (dos.cards && dos.cards.length)
        ? `<div class="dossier-cards">` + dos.cards.map(c => `
            <div class="dc-card">
              <div class="dc-k">${esc(c.k)}</div>
              <h4>${esc(c.t)}</h4>
              <p>${esc(c.b)}</p>
            </div>
          `).join("") + `</div>`
        : ((dos.paragraphs && dos.paragraphs.length)
          ? `<div class="dossier-paras">` + dos.paragraphs.map(para => `<p>${esc(para)}</p>`).join("") + `</div>`
          : "");
      dossierHtml = `
        <details class="dossier-fold">
          <summary class="dossier-summary">
            <span class="dossier-summary-left">
              <span class="dossier-dot"></span>
              <span>${esc(toggleLabel)}</span>
            </span>
            <span class="dossier-chevron">展开深度风物档案 &#9662;</span>
          </summary>
          <div class="dossier-metrics">${metricsHtml}</div>
          ${cardsHtml}
        </details>
      `;
    } else if (album.type === "COLLECTION") {
      if (album.slug === "china") {
        dossierHtml = `
          <details class="dossier-fold">
            <summary class="dossier-summary">
              <span class="dossier-summary-left">
                <span class="dossier-dot"></span>
                <span>华夏山河纵览 · 东极抚远 (135°E) &rarr; 北极漠河 (53°N) &rarr; 长白延边 &rarr; 三晋古建 &rarr; 神都洛阳 &rarr; 荆楚江城</span>
              </span>
              <span class="dossier-chevron">展开纵览 &#9662;</span>
            </summary>
            <div class="dossier-metrics">
              <div class="dm-cell"><div class="dm-k">东极 · 北极</div><div class="dm-v">抚远 135°E · 漠河 53°N</div></div>
              <div class="dm-cell"><div class="dm-k">长白边城</div><div class="dm-v">松花江雾凇 · 图们国门</div></div>
              <div class="dm-cell"><div class="dm-k">三晋 · 神都</div><div class="dm-v">悬空寺 / 木塔 / 龙门</div></div>
              <div class="dm-cell"><div class="dm-k">荆楚江城</div><div class="dm-v">珞珈碧瓦 · 曾侯乙编钟</div></div>
            </div>
          </details>
        `;
      } else {
        dossierHtml = `
          <details class="dossier-fold">
            <summary class="dossier-summary">
              <span class="dossier-summary-left">
                <span class="dossier-dot"></span>
                <span>欧陆气候与行纪总览 · 巴黎 (Cfb) &rarr; 塞维利亚 (Csa) &rarr; 波尔图 (Csb) &rarr; 慕尼黑 &rarr; 克卢日 (Dfb)</span>
              </span>
              <span class="dossier-chevron">展开纵览 &#9662;</span>
            </summary>
            <div class="dossier-metrics">
              <div class="dm-cell"><div class="dm-k">西欧 · 巴黎 / 塞维利亚</div><div class="dm-v">Cfb 温带海洋 → Csa 炽热夏干</div></div>
              <div class="dm-cell"><div class="dm-k">大西洋 · 波尔图 / 航展</div><div class="dm-v">Csb 寒流海雾 · ±10G 峡谷特技</div></div>
              <div class="dm-cell"><div class="dm-k">中欧 · 慕尼黑</div><div class="dm-v">圣母铜穹 · 德意志航天圣殿</div></div>
              <div class="dm-cell"><div class="dm-k">东欧 · 克卢日-纳波卡</div><div class="dm-v">特兰西瓦尼亚三语古城</div></div>
            </div>
          </details>
        `;
      }
    }

    box.innerHTML = `
      <div class="meta-top-row">
        <span class="meta-pin-wrap">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" class="icon-pin"><path d="M12 21s-6.5-5.2-6.5-11a6.5 6.5 0 1 1 13 0c0 5.8-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.2"/></svg>
          <span>${esc(album.coords_label || "")}</span>
        </span>
      </div>
      <div class="meta-main-row">
        <div class="meta-title-block">
          <h1 class="meta-title">${esc(album.title)}<span class="meta-title-cn">${esc(album.title_cn)}</span></h1>
          <div class="meta-subtitle">${esc(album.subtitle || "")}</div>
        </div>
      </div>
      ${album.intro ? `<p class="meta-intro">${esc(album.intro)}</p>` : ""}
      ${dossierHtml}
    `;
  }

  function renderAlbumView(slug) {
    const album = ALBUM_BY_SLUG[slug] || DATA.albums[0];
    if (!album) return;
    document.documentElement.setAttribute("data-culture", album.culture || "europe");
    document.documentElement.setAttribute("data-album-slug", album.slug || "");
    renderSidebar(album.slug, null);
    renderAlbumHeader(album);

    const toolbar = document.getElementById("albumToolbar");
    const content = document.getElementById("albumContent");
    const inlineMapWrap = document.getElementById("albumInlineMapWrap");
    const mediumGroup = document.getElementById("mediumFilterGroup");
    const journalBox = document.getElementById("albumJournalBox");

    if (!isAlbumLoaded(album.slug)) {
      if (journalBox) journalBox.hidden = true;
      toolbar.hidden = false;
      inlineMapWrap.hidden = true;
      content.hidden = false;
      content.innerHTML = `<div class="async-view-loading"><span>正在载入「${esc(album.title_cn || album.title)}」影像与风物考据档案…</span></div>`;
      const reqSlug = album.slug;
      ensureAlbumLoaded(reqSlug)
        .then(() => {
          if (state.route.view === "album" && (state.route.slug === reqSlug || (!state.route.slug && reqSlug === DATA.albums[0].slug))) {
            renderAlbumView(reqSlug);
          }
        })
        .catch(() => {
          if (state.route.view !== "album") return;
          content.innerHTML = `<div class="async-view-loading"><span>专辑数据拉取受阻，请重试</span><button type="button" class="async-retry-btn" id="retryAlbumLoadBtn">重新加载</button></div>`;
          const rb = document.getElementById("retryAlbumLoadBtn");
          if (rb) rb.addEventListener("click", () => renderAlbumView(reqSlug));
        });
      return;
    }

    if (album.status === "upcoming") {
      if (journalBox) journalBox.hidden = true;
      toolbar.hidden = true;
      content.hidden = false;
      inlineMapWrap.hidden = false;
      content.innerHTML = `
        <div class="upcoming-stage">
          <div class="upcoming-card">
            <h3>${esc(album.title)} · ${esc(album.title_cn)}（待导入影像专辑位）</h3>
            <p>该地区的 3D 地球仪经纬坐标、跨洲际航线弧线与下方真实街道地图均已完成预接入。当你准备好这批照片后，只需在 <code>data/portfolio_data.js</code> 中补充对应的照片清单，即可自动拥有画报流、瀑布网格墙、纸上变奏穿插与深度风物档案。</p>
            <div class="upcoming-code">Planned Pins: ${(album.locations || []).map(l => `${l.name} (${l.lat.toFixed(2)}°N, ${l.lng.toFixed(2)}°E)`).join("  ·  ")}</div>
          </div>
        </div>
      `;
      renderInlineMapForAlbum(album);
      return;
    }

    toolbar.hidden = false;
    document.querySelectorAll("#albumToolbar [data-mode]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-mode") === state.albumMode);
    });
    document.querySelectorAll("#albumToolbar [data-medium]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-medium") === state.mediumFilter);
    });
    if (mediumGroup) mediumGroup.hidden = state.albumMode === "map";

    if (state.albumMode === "map") {
      if (journalBox) journalBox.hidden = true;
      content.hidden = true;
      inlineMapWrap.hidden = false;
      renderInlineMapForAlbum(album);
      return;
    }

    renderAlbumJournalAtlas(album);
    content.hidden = false;
    inlineMapWrap.hidden = true;

    const seq = buildAlbumSequence(album, state.mediumFilter);
    // Optional active landmark filter banner
    let filterBannerHtml = "";
    if (state.spotFilterId && DATA.sketch_maps && DATA.sketch_maps[album.slug]) {
      const activeSp = DATA.sketch_maps[album.slug].spots.find(s => s.id === state.spotFilterId);
      const matchCount = seq.filter(e => e.kind === "photo").length;
      if (activeSp) {
        filterBannerHtml = `
          <div class="spot-filter-banner" id="spotFilterBanner">
            <span>&#10022; 正在仅看手账地标：<strong>${esc(activeSp.num)} ${esc(activeSp.name)}</strong>（共 ${matchCount} 帧实拍）</span>
            <button type="button" class="ja-btn" data-clear-spot-filter="1">显示本城全部作品 &times;</button>
          </div>
        `;
      }
    }

    // Build lightbox array matching visible order
    const lbList = [];
    const lbIndexByItem = new Map();
    seq.forEach(entry => {
      if (entry.kind === "photo") {
        const p = entry.data;
        lbIndexByItem.set(entry, lbList.length);
        lbList.push({
          src: p.web_rel,
          thumbSrc: p.thumb_rel || "",
          title: `${p.title} · ${p.cn}`,
          meta: `${p.exif_str} · ${p.filter_label}`,
          photoId: p.id
        });
      } else if (entry.kind === "art") {
        const a = entry.data;
        lbIndexByItem.set(entry, lbList.length);
        lbList.push({
          src: a.web_rel,
          thumbSrc: a.thumb_rel || "",
          title: `${a.title} · ${a.cn}`,
          meta: `${a.medium} · Source: ${a.source_photo}`,
          photoId: entry.sourcePhotoId || null
        });
      }
    });
    state.lbItems = lbList;

    if (state.albumMode === "masonry") {
      const cells = seq.filter(e => e.kind === "photo" || e.kind === "art").map((entry, cellIdx) => {
        const idx = lbIndexByItem.get(entry);
        const mLoadAttr = cellIdx >= 6 ? 'loading="lazy" decoding="async"' : 'decoding="async"';
        if (entry.kind === "photo") {
          const p = entry.data;
          const hasNote = !!resolveNoteEntry(p.id);
          return `
            <div class="masonry-cell" data-lb-idx="${idx}" data-photo-id="${esc(p.id)}">
              <img src="${esc(p.thumb_rel || p.web_rel)}" alt="${esc(p.title)}" ${mLoadAttr} onerror="window.__retryImg(this, '${esc(p.web_rel)}')" />
              <div class="masonry-hover">
                <div>
                  <div class="mh-title">${esc(p.title)}</div>
                  <div class="mh-sub">${esc(p.cn)} · ${esc(p.filter_label)}</div>
                </div>
                ${hasNote ? `<button type="button" class="mh-pill" data-open-drawer="${esc(p.id)}">&#10022; 档案</button>` : ""}
              </div>
            </div>
          `;
        } else {
          const a = entry.data;
          const aid = String(a.id || "");
          const badge = a.kind === "graphite"
            ? "GRAPHITE"
            : (aid.startsWith("ca") ? "ABSTRACT INK" : (aid.startsWith("c") ? "SCROLL" : (a.kind === "zine" ? "ZINE PLATE" : "ABSTRACT")));
          return `
            <div class="masonry-cell" data-lb-idx="${idx}">
              <span class="masonry-kind-tag">${badge}</span>
              <img src="${esc(a.thumb_rel || a.web_rel)}" alt="${esc(a.title)}" ${mLoadAttr} onerror="window.__retryImg(this, '${esc(a.web_rel)}')" />
              <div class="masonry-hover">
                <div>
                  <div class="mh-title">${esc(a.title)}</div>
                  <div class="mh-sub">${esc(a.cn)}</div>
                </div>
              </div>
            </div>
          `;
        }
      });
      const specEntries = seq.filter(e => e.kind === "specimen");
      const specHtml = specEntries.map(e => renderSpecimenCard(e.data)).join("");
      const specSectionHtml = specHtml ? `
        <section class="monograph-showcase" id="albumMonographSection">
          <div class="monograph-section-head">
            <span class="ms-kicker">&#10022; CURATORIAL FIELD MONOGRAPH &middot; 本章博物企划专栏</span>
            <span class="ms-count">${specEntries.length} 篇专题</span>
          </div>
          <div class="editorial-flow">${specHtml}</div>
        </section>
      ` : "";
      content.innerHTML = `
        ${filterBannerHtml}
        <div class="masonry-grid">${cells.join("")}</div>
        ${specSectionHtml}
      `;
      return;
    }

    // EDITORIAL FLOW (Smart wide / diptych pairing + seamless interwoven art plates & visual specimen cards!)
    const blocks = [];
    let i = 0;
    while (i < seq.length) {
      const entry = seq[i];
      if (entry.kind === "chapter_banner") {
        const ch = entry.album;
        blocks.push(`
          <div class="ch-section-banner">
            <div class="ch-banner-title">${esc(ch.title)} · ${esc(ch.title_cn)} <span style="font-weight:400;color:var(--muted);font-size:0.85em;">— ${esc(ch.subtitle)}</span></div>
            <div class="ch-banner-meta">${esc(ch.coords_label)}</div>
          </div>
        `);
        i += 1;
        continue;
      }

      if (entry.kind === "art") {
        blocks.push(renderArtInterlude(entry.data, lbIndexByItem.get(entry)));
        i += 1;
        continue;
      }

      if (entry.kind === "specimen") {
        blocks.push(renderSpecimenCard(entry.data));
        i += 1;
        continue;
      }

      // entry.kind === 'photo'
      const p = entry.data;
      const isWide = p.ratio === "2.39:1" || p.ratio === "16:9" || p.ratio === "3:2";
      if (isWide) {
        blocks.push(`<div class="ed-row-single">${renderPhotoFigure(p, "is-wide", lbIndexByItem.get(entry))}</div>`);
        i += 1;
      } else {
        const next = seq[i + 1];
        const nextIsVertPhoto = next && next.kind === "photo" && !(next.data.ratio === "2.39:1" || next.data.ratio === "16:9" || next.data.ratio === "3:2");
        if (nextIsVertPhoto) {
          blocks.push(`
            <div class="ed-row-pair">
              ${renderPhotoFigure(p, "", lbIndexByItem.get(entry))}
              ${renderPhotoFigure(next.data, "", lbIndexByItem.get(next))}
            </div>
          `);
          i += 2;
        } else {
          blocks.push(`<div class="ed-row-single">${renderPhotoFigure(p, "is-solo-vert", lbIndexByItem.get(entry))}</div>`);
          i += 1;
        }
      }
    }
    content.innerHTML = `${filterBannerHtml}<div class="editorial-flow">${blocks.join("")}</div>`;
  }

  /* ==================== REAL INTERACTIVE LEAFLET MAPS ==================== */
  function makePinIcon(isUpcoming) {
    return window.L.divIcon({
      className: "",
      html: `<div class="pin-dot ${isUpcoming ? "is-upcoming" : ""}"></div>`,
      iconSize: [13, 13],
      iconAnchor: [6.5, 6.5],
      popupAnchor: [0, -8]
    });
  }

  function makeLandmarkPopup(lm) {
    const hasNote = !!DATA.photo_notes[lm.id];
    return `
      <div class="map-pop">
        <img src="${esc(lm.thumb)}" alt="${esc(lm.name)}" loading="lazy" decoding="async" onerror="window.__retryImg(this)" />
        <div class="map-pop-body">
          <div class="map-pop-k">${esc(lm.date)} &middot; ${lm.lat.toFixed(4)}°N, ${lm.lon.toFixed(4)}°E</div>
          <div class="map-pop-t">${esc(lm.name)}</div>
          <div class="map-pop-en">${esc(lm.en)}</div>
          <div class="map-pop-actions">
            ${hasNote ? `<button type="button" class="map-pop-btn primary" data-open-drawer="${esc(lm.id)}">✦ 深度档案</button>` : ""}
            <button type="button" class="map-pop-btn" data-open-photo="${esc(lm.id)}">高清大图</button>
          </div>
        </div>
      </div>
    `;
  }

  function populateMapLayers(mapObj, targetLayerGroup, filterCity) {
    targetLayerGroup.clearLayers();
    const landmarks = filterCity
      ? DATA.landmarks.filter(l => l.city === filterCity)
      : DATA.landmarks;

    // Dashed route polyline between published cities on overview
    if (!filterCity) {
      const routePts = [
        [48.8566, 2.3522],
        [37.3891, -5.9845],
        [41.1496, -8.6110]
      ];
      window.L.polyline(routePts, { color: "#dc2626", weight: 2, opacity: 0.72, dashArray: "6 6" }).addTo(targetLayerGroup);

      const futurePts = [
        [48.8566, 2.3522],
        [48.1351, 11.5820],
        [45.6427, 25.5887],
        [39.9042, 116.4074]
      ];
      window.L.polyline(futurePts, { color: "#64748b", weight: 1.5, opacity: 0.55, dashArray: "4 7" }).addTo(targetLayerGroup);
    }

    landmarks.forEach(lm => {
      const m = window.L.marker([lm.lat, lm.lon], { icon: makePinIcon(false) });
      m.bindPopup(makeLandmarkPopup(lm), { maxWidth: 260 });
      m.addTo(targetLayerGroup);
    });

    // Upcoming city markers (on world map or matching upcoming album)
    DATA.albums.filter(a => a.status === "upcoming").forEach(alb => {
      if (filterCity && filterCity !== alb.slug) return;
      (alb.locations || []).forEach(loc => {
        const m = window.L.marker([loc.lat, loc.lng], { icon: makePinIcon(true) });
        m.bindPopup(`
          <div class="map-pop">
            <div class="map-pop-body">
              <div class="map-pop-k">UPCOMING · ${esc(alb.title.toUpperCase())}</div>
              <div class="map-pop-t">${esc(loc.name)} · ${esc(loc.cn || "")}</div>
              <div class="map-pop-en">${loc.lat.toFixed(4)}°N, ${loc.lng.toFixed(4)}°E · 待导入照片</div>
            </div>
          </div>
        `, { maxWidth: 240 });
        m.addTo(targetLayerGroup);
      });
    });
  }

  function applyBasemap(style) {
    state.basemap = style;
    if (worldMap && worldTileLayer) {
      worldMap.removeLayer(worldTileLayer);
      worldTileLayer = createBasemapLayer(style).addTo(worldMap);
    }
    if (inlineMap && inlineTileLayer) {
      inlineMap.removeLayer(inlineTileLayer);
      inlineTileLayer = createBasemapLayer(style).addTo(inlineMap);
    }
    document.querySelectorAll("[data-basemap]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-basemap") === style);
    });
  }

  function renderInlineMapForAlbum(album) {
    const ctrl = document.getElementById("albumMapControls");
    if (ctrl) {
      ctrl.innerHTML = `
        <span class="map-style-label">底图:</span>
        <button type="button" class="chip-btn ${state.basemap === "streets" ? "active" : ""}" data-basemap="streets">高清街景</button>
        <button type="button" class="chip-btn ${state.basemap === "light" ? "active" : ""}" data-basemap="light">极简灰白</button>
        <button type="button" class="chip-btn ${state.basemap === "dark" ? "active" : ""}" data-basemap="dark">暗夜</button>
        <button type="button" class="chip-btn ${state.basemap === "satellite" ? "active" : ""}" data-basemap="satellite">实景卫星</button>
        <span class="map-count-note">点击红色坐标点查看实景照片与深度档案</span>
      `;
    }

    const container = document.getElementById("albumInlineMap");
    if (!container) return;
    if (!window.L || !DATA.landmarks.length) {
      container.innerHTML = '<div class="async-view-loading"><span>正在按需载入实景地图引擎…</span></div>';
      Promise.all([ensureLeafletLoaded(), ensureLandmarksLoaded()])
        .then(() => {
          container.innerHTML = "";
          if (state.route.view === "album" && (state.albumMode === "map" || album.status === "upcoming")) {
            renderInlineMapForAlbum(album);
          }
        })
        .catch(() => {
          container.innerHTML = '<div class="async-view-loading"><span>地图组件加载受阻</span><button type="button" class="async-retry-btn" id="retryInlineMapBtn">点击重试</button></div>';
          const rb = document.getElementById("retryInlineMapBtn");
          if (rb) rb.addEventListener("click", () => { leafletPromise = null; renderInlineMapForAlbum(album); });
        });
      return;
    }

    if (!inlineMap) {
      inlineMap = window.L.map(container, { scrollWheelZoom: true });
      inlineTileLayer = createBasemapLayer(state.basemap).addTo(inlineMap);
      inlineMarkersLayer = window.L.layerGroup().addTo(inlineMap);
    }

    const filterCity = album.type === "COLLECTION" ? null : album.slug;
    populateMapLayers(inlineMap, inlineMarkersLayer, filterCity);

    setTimeout(() => {
      inlineMap.invalidateSize();
      const pts = [];
      if (filterCity) {
        DATA.landmarks.filter(l => l.city === filterCity).forEach(l => pts.push([l.lat, l.lon]));
        if (!pts.length && album.locations) {
          album.locations.forEach(loc => pts.push([loc.lat, loc.lng]));
        }
      } else {
        DATA.landmarks.forEach(l => pts.push([l.lat, l.lon]));
      }
      if (pts.length >= 2) {
        inlineMap.fitBounds(window.L.latLngBounds(pts), { padding: [52, 52], maxZoom: 15, animate: false });
      } else if (pts.length === 1) {
        inlineMap.setView(pts[0], 15, { animate: false });
      } else {
        inlineMap.setView([album.lat, album.lng], 12, { animate: false });
      }
    }, 90);
  }

  function renderWorldMapView(focusLandmarkId) {
    renderSidebar(null, "map");

    const pillsWrap = document.getElementById("worldMapJumpPills");
    const countEl = document.getElementById("mapLandmarkCount");
    if (countEl) countEl.textContent = `${DATA.landmarks.length} 个实拍精准坐标 + 慕尼黑 / 罗马尼亚 / 中国预告点位`;

    const presets = [
      { label: "欧洲实拍全览", lat: 43.2, lng: -3.2, z: 5 },
      { label: "欧亚全图", lat: 42.0, lng: 48.0, z: 3 },
      { label: "巴黎 Paris", lat: 48.867, lng: 2.322, z: 13 },
      { label: "塞维利亚 Seville", lat: 37.387, lng: -5.992, z: 15 },
      { label: "波尔图 & 航展 Porto", lat: 41.144, lng: -8.622, z: 14 },
      { label: "慕尼黑 (预告)", lat: 48.135, lng: 11.582, z: 11 },
      { label: "罗马尼亚 (预告)", lat: 45.64, lng: 25.58, z: 6 },
      { label: "中国 (预告)", lat: 35.86, lng: 104.2, z: 4 }
    ];
    if (pillsWrap) {
      pillsWrap.innerHTML = presets.map((pr, idx) =>
        `<button type="button" class="tag-chip is-clickable" data-fly="${idx}">${esc(pr.label)}</button>`
      ).join("");
      pillsWrap.querySelectorAll("[data-fly]").forEach(btn => {
        btn.addEventListener("click", () => {
          const pr = presets[Number(btn.getAttribute("data-fly"))];
          if (worldMap && pr) worldMap.flyTo([pr.lat, pr.lng], pr.z, { duration: 1.1 });
        });
      });
    }

    const container = document.getElementById("worldLeafletMap");
    if (!container) return;
    if (!window.L || !DATA.landmarks.length) {
      container.innerHTML = '<div class="async-view-loading"><span>正在按需载入世界实景地图…</span></div>';
      Promise.all([ensureLeafletLoaded(), ensureLandmarksLoaded()])
        .then(() => {
          container.innerHTML = "";
          if (state.route.view === "map") renderWorldMapView(focusLandmarkId);
        })
        .catch(() => {
          container.innerHTML = '<div class="async-view-loading"><span>地图引擎加载受阻</span><button type="button" class="async-retry-btn" id="retryWorldMapBtn">点击重试</button></div>';
          const rb = document.getElementById("retryWorldMapBtn");
          if (rb) rb.addEventListener("click", () => { leafletPromise = null; renderWorldMapView(focusLandmarkId); });
        });
      return;
    }

    if (!worldMap) {
      worldMap = window.L.map(container, { scrollWheelZoom: true });
      worldTileLayer = createBasemapLayer(state.basemap).addTo(worldMap);
      worldMarkersLayer = window.L.layerGroup().addTo(worldMap);
    }

    populateMapLayers(worldMap, worldMarkersLayer, null);

    setTimeout(() => {
      worldMap.invalidateSize();
      if (focusLandmarkId && LANDMARK_BY_ID[focusLandmarkId]) {
        const lm = LANDMARK_BY_ID[focusLandmarkId];
        worldMap.setView([lm.lat, lm.lon], 16, { animate: true });
        worldMarkersLayer.eachLayer(layer => {
          if (layer.getLatLng) {
            const ll = layer.getLatLng();
            if (Math.abs(ll.lat - lm.lat) < 0.0002 && Math.abs(ll.lng - lm.lon) < 0.0002) {
              layer.openPopup();
            }
          }
        });
      } else {
        worldMap.setView([43.2, -3.2], 5, { animate: false });
      }
    }, 90);
  }

  /* ==================== ABOUT VIEW + DOTTED 3D MINI-GLOBE (agarun /about) ==================== */
  let cachedLandDots = null;

  function computeLandDots() {
    if (cachedLandDots) return cachedLandDots;
    const features = getLandFeatures();
    if (!features.length || !window.d3 || !window.d3.geoContains) return [];
    const fc = { type: "FeatureCollection", features };
    const dots = [];
    const N = 3200;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const y = 1 - (i / (N - 1)) * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      const x = Math.cos(theta) * r;
      const z = Math.sin(theta) * r;
      const lat = Math.asin(y) * (180 / Math.PI);
      const lng = Math.atan2(x, z) * (180 / Math.PI);
      if (window.d3.geoContains(fc, [lng, lat])) {
        dots.push([x, y, z]);
      }
    }
    cachedLandDots = dots;
    return dots;
  }

  function startAboutMiniGlobe() {
    stopAboutMiniGlobe();
    const canvas = document.getElementById("aboutMiniGlobe");
    if (!canvas) return;
    if (!window.d3 || !window.topojson || !window.WORLD_LAND_TOPO) {
      ensureMiniGlobeDeps()
        .then(() => {
          if (state.route.view === "about") startAboutMiniGlobe();
        })
        .catch(() => {});
      return;
    }
    const ctx = canvas.getContext("2d");
    const dots = computeLandDots();

    // Destination markers in unit 3D sphere coords
    const markerPts = [];
    DATA.albums.forEach(alb => {
      if (alb.type === "COLLECTION") return;
      const rad = Math.PI / 180;
      const latR = alb.lat * rad;
      const lngR = alb.lng * rad;
      markerPts.push({
        x: Math.cos(latR) * Math.sin(lngR),
        y: Math.sin(latR),
        z: Math.cos(latR) * Math.cos(lngR),
        upcoming: alb.status === "upcoming"
      });
    });

    let rotY = -0.55;
    const tiltX = 0.42;
    let dragging = false;
    let lastX = 0;

    canvas.onpointerdown = e => { dragging = true; lastX = e.clientX; };
    window.addEventListener("pointerup", () => { dragging = false; });
    canvas.onpointermove = e => {
      if (!dragging) return;
      rotY += (e.clientX - lastX) * 0.008;
      lastX = e.clientX;
    };

    const W = canvas.width;
    const H = canvas.height;
    const R = W * 0.44;
    const cx = W / 2;
    const cy = H / 2;

    function draw() {
      if (!dragging) rotY += 0.0038;
      const isDark = state.theme === "darkroom";
      ctx.clearRect(0, 0, W, H);

      // Soft sphere base
      const grad = ctx.createRadialGradient(cx - R * 0.25, cy - R * 0.25, R * 0.1, cx, cy, R);
      if (isDark) {
        grad.addColorStop(0, "rgba(38,44,58,0.65)");
        grad.addColorStop(1, "rgba(18,21,29,0.92)");
      } else {
        grad.addColorStop(0, "rgba(255,255,255,0.95)");
        grad.addColorStop(1, "rgba(235,238,243,0.75)");
      }
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      const cosY = Math.cos(rotY), sinY = Math.sin(rotY);
      const cosX = Math.cos(tiltX), sinX = Math.sin(tiltX);

      // Draw land dot-matrix
      for (let i = 0; i < dots.length; i++) {
        const [x, y, z] = dots[i];
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        const y2 = y * cosX - z1 * sinX;
        const z2 = y * sinX + z1 * cosX;
        if (z2 <= 0) continue;
        const px = cx + x1 * R;
        const py = cy - y2 * R;
        const alpha = 0.16 + z2 * 0.56;
        ctx.fillStyle = isDark ? `rgba(180,190,210,${alpha.toFixed(2)})` : `rgba(55,65,81,${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(px, py, 1.35 + z2 * 1.0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw crimson destination pins
      markerPts.forEach(m => {
        const x1 = m.x * cosY + m.z * sinY;
        const z1 = -m.x * sinY + m.z * cosY;
        const y2 = m.y * cosX - z1 * sinX;
        const z2 = m.y * sinX + z1 * cosX;
        if (z2 <= 0.05) return;
        const px = cx + x1 * R;
        const py = cy - y2 * R;
        ctx.fillStyle = m.upcoming ? "rgba(239,68,68,0.48)" : "rgba(220,38,38,0.95)";
        ctx.beginPath();
        ctx.arc(px, py, m.upcoming ? 4.2 : 5.6, 0, Math.PI * 2);
        ctx.fill();
      });

      miniGlobeAnimId = requestAnimationFrame(draw);
    }
    draw();
  }

  function stopAboutMiniGlobe() {
    if (miniGlobeAnimId) {
      cancelAnimationFrame(miniGlobeAnimId);
      miniGlobeAnimId = null;
    }
  }

  /* ==================== CURATED OPEN-SOURCE RESEARCH & ARCHITECTURE INDEX ==================== */
  const OPEN_SOURCE_CATEGORIES = [
    { id: "all", label: "全部方案 All" },
    { id: "adopted", label: "本站已落地架构" },
    { id: "culling", label: "AI 选片与清洗" },
    { id: "film", label: "胶片模拟与 LUT" },
    { id: "gallery", label: "开源网页画廊" },
    { id: "print", label: "纸上画册与 Zine" },
  ];

  const OPEN_SOURCE_ITEMS = [
    // ---- Adopted / Built Architecture ----
    {
      cat: "adopted", adopted: true, tag: "3D 地球仪 · 地理可视化",
      name: "Globe.gl + D3-geo + TopoJSON",
      url: "https://github.com/vasturiano/globe.gl",
      stack: "Three.js / WebGL / 自建中国 34 省 GeoJSON",
      desc: "本站开篇 3D 交互地球仪引擎：结合 D3-geo 与 TopoJSON，全本地离线加载世界国界与中国 34 省级统一边界（含台湾省），支持浅墨素图 / 极简线稿 / 地形浮雕 / 夜幕灯火四风格与双色足迹层级。"
    },
    {
      cat: "adopted", adopted: true, tag: "双区直连实景地图",
      name: "Leaflet 1.9.4 + 高德 / Esri 双引擎",
      url: "https://leafletjs.com/",
      stack: "Leaflet / WGS-84→GCJ-02 精确纠偏",
      desc: "驱动全站 17 城手账漫画实景地图：国内城市直连高德 AutoNavi（毫秒级加载至 z=18，内置 WGS-84→GCJ-02 数学纠偏零偏移），欧洲城市直连 Esri World Street / Imagery，搭配 113 枚水彩邮票贴纸。"
    },
    {
      cat: "adopted", adopted: true, tag: "自研色彩科学",
      name: "OKLCh 传世中国色 + 电影胶片 LUT 双轨调色",
      url: "https://github.com/imnz730/LUTs",
      stack: "Python / NumPy / Pillow / OKLCh / 3D LUT",
      desc: "欧洲篇采用开源电影印片 LUT（Fuji 3513DI、Kodak 2383 D65、Kodachrome 64、Classic Chrome、Acros+R）；华夏篇自研感知均匀 OKLCh 传世中国色配方（千里青绿、汝窑雪霁、宫墙朱赭、宣纸淡墨、长安灯华、乐凯烟火）。"
    },
    {
      cat: "adopted", adopted: true, tag: "零 CDN 纯静态极速交付",
      name: "GitHub Pages 零后端 + 本地化资源栈",
      url: "https://pages.github.com/",
      stack: "WebP 多档压缩 / FontAwesome / Fancybox 本地化",
      desc: "全站零外部 CDN 依赖（字体 WOFF2 子集、图表与 3D 库全部本地化），通过 Python 自动化管线输出全分辨率与缩略图双档 WebP，并同步驱动主站博客（首页首屏图片体积压缩 96%）。"
    },
    {
      cat: "adopted", adopted: true, tag: "策展百科与交互伴游",
      name: "维基百科 CC BY-SA 交叉考据 + 22 座博物专栏",
      url: "https://zh.wikipedia.org/",
      stack: "结构化 JSON 档案 / 45 枚 Charley Harper 风格徽标",
      desc: "为 18 章 520+ 成片配套维基百科深度风物档案、传世实考诗词题款、10 式欧洲教堂十字分类图谱等 22 座策展专栏，以及桌面/移动端全适配的小七（Xiaoli）11 态精灵帧伴游。"
    },

    // ---- AI Culling & Triage ----
    {
      cat: "culling", adopted: false, tag: "本地 AI 9 维评分",
      name: "ncoevoet/facet",
      url: "https://github.com/ncoevoet/facet",
      stack: "Python / FastAPI / Web UI",
      desc: "面向海量连拍的离线 AI 选片器，支持美学、构图、眼部与全局锐度、动态范围等 9 维打分，并自动完成连拍分组、闭眼标记、相似去重与全景识别，极适合航展高速连拍初筛。"
    },
    {
      cat: "culling", adopted: false, tag: "跨平台开源 DAM",
      name: "digiKam",
      url: "https://www.digikam.org/",
      stack: "C++ / Qt / 深度学习画质评估",
      desc: "老牌专业开源照片资产管理系统，内置 Image Quality Scanner（传统锐度/噪点 + AI 美学自动标色）及感知哈希查重，适合长期维护数万张级个人摄影底片库。"
    },
    {
      cat: "culling", adopted: false, tag: "脚本化批量清洗",
      name: "rawatrob/Photo-Culling",
      url: "https://github.com/rawatrob/Photo-Culling",
      stack: "Python / imagehash / OpenCV",
      desc: "轻量命令行预清洗脚本，组合感知哈希去重、OpenCV 拉普拉斯方差清晰度检测与亮度评分自动分拣；本站的自动化初筛与快门模糊审计脚本即借鉴该流水线思路。"
    },
    {
      cat: "culling", adopted: false, tag: "人脸眨眼与锐度追踪",
      name: "h4hardik/photo-culler",
      url: "https://github.com/h4hardik/photo-culler",
      stack: "Python / MediaPipe / OpenCV",
      desc: "结合多算法锐度检测、MediaPipe 人脸/眨眼判定与感知哈希去重，自动按画质分级归档，适合人像与街头抓拍连拍筛片。"
    },

    // ---- Film Simulation & Color Grading ----
    {
      cat: "film", adopted: false, tag: "物理光谱级胶片模拟",
      name: "andreavolpato/spektrafilm (agx-emulsion)",
      url: "https://github.com/andreavolpato/spektrafilm",
      stack: "Python / 真实胶片 Datasheet / Halation",
      desc: "新一代开源 Dehancer 替代方案：直接读取 Kodak、Fujifilm 厂商光谱数据手册，物理级模拟负片曝光、染料耦合、光学光晕与银盐颗粒，可导出标准 LUT 并集成至 Darktable / ART。"
    },
    {
      cat: "film", adopted: false, tag: "GPU 现代非破坏修图",
      name: "CyberTimon/RapidRAW",
      url: "https://github.com/CyberTimon/RapidRAW",
      stack: "Rust / React / GPU 加速",
      desc: "界面极为现代的开源非破坏性修图软件，原生内置 Film Emulations、Halation（电影红晕）、Grain（银盐颗粒）、Glow 柔光与暗角滑块，上手门槛远低于传统暗房软件。"
    },
    {
      cat: "film", adopted: false, tag: "数百款开源 HaldCLUT",
      name: "cedeber/hald-clut",
      url: "https://github.com/cedeber/hald-clut",
      stack: "HaldCLUT (.png) / RawTherapee / Fuji X-Trans",
      desc: "GitHub 知名开源 HaldCLUT 汇总库，打包 RawTherapee 胶片模拟集、PictureFX 与富士模拟（涵盖 Portra、Kodachrome、Tri-X、Velvia、Classic Chrome、Ilford HP5 等数百款经典胶片）。"
    },
    {
      cat: "film", adopted: false, tag: "1,100+ 色彩胶片预设",
      name: "G'MIC + Popul-AR/gmic-luts",
      url: "https://gmic.eu/",
      stack: "C++ / CLI / HaldCLUT / .cube 导出",
      desc: "法国 GREYC 科研机构维护的图像处理框架，内置 1,100+ 胶片与色彩预设（含 Pat David 经典胶片库），支持 CLI 批处理并可借助 gmic-luts 批量导出为通用 .cube 3D LUT。"
    },
    {
      cat: "film", adopted: true, tag: "电影印片 3D LUT",
      name: "imnz730/LUTs (Kodak 2383 & Fuji 3513DI)",
      url: "https://github.com/imnz730/LUTs",
      stack: "Rec.709 .cube 3D LUT",
      desc: "社区经典影视胶片拷贝模拟 LUT 集合，涵盖 Kodak 2383 D55/D60/D65 与 Fuji 3513DI 电影冷调印片特性，是本站巴黎、塞维利亚与杜罗河航展调色的核心参考基准。"
    },
    {
      cat: "film", adopted: false, tag: "开源 RAW 暗房生态",
      name: "Darktable + t3mujinpack / Film Simulation Panel",
      url: "https://www.darktable.org/",
      stack: "Darktable / Lab 曲线 / Lua 插件",
      desc: "开源界 Lightroom + 达芬奇；搭配 t3mujinpack 胶片预设包与 bastibe 的富士/理光一键模拟面板，结合 diffuse or sharpen 与 LUT 3D 模块可实现电影级可控精修。"
    },
    {
      cat: "film", adopted: false, tag: "原生 HaldCLUT 工作站",
      name: "RawTherapee & ART (Another RawTherapee)",
      url: "https://rawtherapee.com/",
      stack: "C++ / HaldCLUT / .cube / .mcurves",
      desc: "开箱即用支持整夹加载 HaldCLUT 实时对比上百款胶片；其轻量分支 ART 界面更简洁现代，原生支持 .cube 3D LUT 与局部蒙版。"
    },
    {
      cat: "film", adopted: false, tag: "配方化 CLI 批量调色",
      name: "AgX / lutgen-rs / Raw-Alchemy",
      url: "https://github.com/zhjngli/AgX",
      stack: "Rust / Python / TOML 配方",
      desc: "面向代码工作流的命令行批量调色生态：zhjngli/AgX 用可读 TOML 配方驱动 .cube 渲染，lutgen-rs 极速按色板统一画集影调，Raw-Alchemy 精准映射影视 LUT 至静态照片。"
    },
    {
      cat: "film", adopted: false, tag: "EXIF 摄影白边框与水印",
      name: "phew / camera-watermark / semi-utils",
      url: "https://github.com/chaoyangnz/phew",
      stack: "JSX→SVG + libvips / PWA / CLI",
      desc: "自动解析 Sony/Leica/Fuji 相机参数生成画廊风白边与参数铭牌（phew 基于 libvips 无损出图，camera-watermark 提供离线 PWA，semi-utils 支持命令行批处理）。"
    },

    // ---- Open-Source Web Galleries & Inspiration ----
    {
      cat: "gallery", adopted: true, tag: "3D 地球仪画廊核心灵感",
      name: "agarun/photos (photos.agarun.com)",
      url: "https://github.com/agarun/photos",
      stack: "Next.js / Three.js / Tailwind CSS",
      desc: "将 3D 交互地球仪、极简左右分栏目录与多视图画廊优雅融合的标杆开源作品集，直接启发了本站的开篇 3D 地球仪漫游入口与整体视觉骨架。"
    },
    {
      cat: "gallery", adopted: false, tag: "WebGPU / HDR 旗舰画廊",
      name: "Afilmory/afilmory",
      url: "https://github.com/Afilmory/afilmory",
      stack: "Modern Web / WebGL & WebGPU / HDR Gain-Map",
      desc: "高星开源摄影画廊，支持 WebGL/WebGPU 丝滑缩放、HDR Gain-Map 高动态范围显示、自动 EXIF 提取、交互式旅行地图与 GitHub/S3 图床同步。"
    },
    {
      cat: "gallery", adopted: false, tag: "全栈地理探索相册",
      name: "HoshinoSuzumi/chronoframe",
      url: "https://github.com/HoshinoSuzumi/chronoframe",
      stack: "全栈自托管 / EXIF / Live Photo",
      desc: "支持相册管理、EXIF 解析、地理足迹探索地图以及实况照片（Live/Motion Photo）回放，适合长期持续更新的个人影像空间。"
    },
    {
      cat: "gallery", adopted: false, tag: "极简 EXIF 参数画廊",
      name: "sambecker/exif-photo-blog",
      url: "https://github.com/sambecker/exif-photo-blog",
      stack: "Next.js / EXIF & 胶片标签",
      desc: "极简克制的开源摄影博客模板，重点突出每张作品的镜头焦段、曝光三角、胶片配方与多维标签筛选。"
    },
    {
      cat: "gallery", adopted: false, tag: "直方图 + 地图画廊",
      name: "PicImpact (besscroft/PicImpact)",
      url: "https://github.com/besscroft/PicImpact",
      stack: "Next.js / Hono.js / WebGL",
      desc: "功能完备的开源摄影作品集方案，集成瀑布流画廊、实时 RGB 色彩直方图、EXIF 详情抽屉、地图视图与 WebGL 大图检视。"
    },
    {
      cat: "gallery", adopted: false, tag: "Astro / Hugo 纯静态站",
      name: "astro-photo-folio & hugo-theme-gallery",
      url: "https://github.com/XD-QIN/astro-photo-folio",
      stack: "Astro / Hugo / WebP & AVIF",
      desc: "极速零后端静态方案代表：XD-QIN/astro-photo-folio 内置双模式与自动压缩，nicokaiser/hugo-theme-gallery 将本地文件夹直接编译为带 EXIF 的静态相册。"
    },
    {
      cat: "gallery", adopted: false, tag: "离线 HTML 相册生成",
      name: "thumbsup & sigal",
      url: "https://github.com/thumbsup/thumbsup",
      stack: "Node.js / Python 纯静态生成",
      desc: "无需任何前端框架，指向本地图片目录即可一键生成可离线双击打开的纯静态 HTML 画廊，原生支持缩略图与水印插件。"
    },
    {
      cat: "gallery", adopted: false, tag: "审美与策展标杆",
      name: "Awwwards / Minimal Gallery / Magnum / AmbientLife",
      url: "https://www.awwwards.com/websites/photography/",
      stack: "画报叙事 / Diptych 并置 / 深空暗房",
      desc: "调研拆解国际一线旅行画报（Ewen Bell、Jonas Roams）、纪实网格（Magnum Photos）与深黑背景航空专题（AmbientLife），奠定本站「画报流 + 双图并置 + 苍穹暗房」的策展节奏。"
    },

    // ---- Print Photo Books & Zines ----
    {
      cat: "print", adopted: false, tag: "Web-to-Print 印刷级 PDF",
      name: "Paged.js",
      url: "https://pagedjs.org/",
      stack: "HTML / CSS @page / Bleed & Crop Marks",
      desc: "用标准 CSS Grid/Flexbox 与 @page 规则将网页直接排成带印刷出血与裁切线的实体画册 PDF，兼顾中文诗句排版、EXIF 角标与跨页双图并置。"
    },
    {
      cat: "print", adopted: false, tag: "现代代码排版 Zine",
      name: "Typst (Fotobuch / pocket8zines / bookletic)",
      url: "https://typst.app/",
      stack: "Typst / YAML 驱动 / 手工 8 页折页拼版",
      desc: "毫秒级编译的现代排版语言，社区生态支持 YAML 自动排写真书（Fotobuch）与单张纸折叠的 8 页手工微型摄影 Zine（pocket8zines）。"
    },
    {
      cat: "print", adopted: false, tag: "CMYK 商业印前排版",
      name: "Scribus + PhotoBookTools-for-Scribus",
      url: "https://www.scribus.net/",
      stack: "桌面 DTP / CMYK / PDF-X",
      desc: "开源界 Adobe InDesign，完整支持 CMYK 色彩管理与商业印刷 PDF/X 交付，配合 Python 插件脚本可一键铺设相册网格与 DPI 裁切。"
    },
    {
      cat: "print", adopted: true, tag: "纸上变奏艺术实验",
      name: "极简 Zine 海报 · 蓝晒 · 铅笔明信片 · 几何徽标",
      url: "#album/europe-2026",
      stack: "普鲁士蓝晒 / 铂钯凹版 / Charley Harper 木刻风",
      desc: "结合 gc-minimal-zine-poster 极简杂志构图思路与塞维利亚手绘明信片启发，在实拍序列间穿插蓝晒、铜版蚀刻、石墨明信片与 45 枚独立抽象博物徽标，形成跨媒介阅读节律。"
    },
  ];

  function renderAboutOpenSource(activeCat) {
    state.aboutOssCat = activeCat || state.aboutOssCat || "all";
    const tabsEl = document.getElementById("aboutOssTabs");
    const gridEl = document.getElementById("aboutOssGrid");
    if (!tabsEl || !gridEl) return;

    tabsEl.innerHTML = OPEN_SOURCE_CATEGORIES.map(c => {
      const cnt = c.id === "all"
        ? OPEN_SOURCE_ITEMS.length
        : OPEN_SOURCE_ITEMS.filter(it => it.cat === c.id).length;
      return `
        <button type="button" class="about-oss-tab ${state.aboutOssCat === c.id ? "is-active" : ""}" data-oss-cat="${esc(c.id)}" role="tab" aria-selected="${state.aboutOssCat === c.id ? "true" : "false"}">
          <span>${esc(c.label)}</span>
          <span class="about-oss-cnt">${cnt}</span>
        </button>
      `;
    }).join("");

    tabsEl.querySelectorAll("[data-oss-cat]").forEach(btn => {
      btn.addEventListener("click", () => renderAboutOpenSource(btn.getAttribute("data-oss-cat")));
    });

    const filtered = state.aboutOssCat === "all"
      ? OPEN_SOURCE_ITEMS
      : OPEN_SOURCE_ITEMS.filter(it => it.cat === state.aboutOssCat);

    gridEl.innerHTML = filtered.map(it => {
      const isExternal = /^https?:\/\//i.test(it.url || "");
      const linkAttrs = isExternal ? `target="_blank" rel="noopener"` : "";
      return `
        <article class="oss-card ${it.adopted ? "is-adopted" : ""}">
          <div class="oss-card-top">
            <span class="oss-tag">${esc(it.tag)}</span>
            ${it.adopted ? `<span class="oss-badge is-adopted">&#10022; 本站采用</span>` : `<span class="oss-badge">调研收录</span>`}
          </div>
          <h3 class="oss-name">
            <a href="${esc(it.url)}" ${linkAttrs} class="oss-link">
              <span>${esc(it.name)}</span>
              <span class="oss-arrow" aria-hidden="true">${isExternal ? "&nearr;" : "&rarr;"}</span>
            </a>
          </h3>
          <div class="oss-stack">${esc(it.stack)}</div>
          <p class="oss-desc">${esc(it.desc)}</p>
        </article>
      `;
    }).join("");
  }

  function renderAboutView() {
    document.documentElement.setAttribute("data-culture", "europe");
    document.documentElement.removeAttribute("data-album-slug");
    renderSidebar(null, "about");
    const stats = document.getElementById("aboutStatsGrid");
    if (stats) {
      const st = DATA.stats || {};
      const photoTotal = st.total_photos || DATA.photos.length;
      const artTotal = st.total_artworks || DATA.artworks.length;
      const noteTotal = st.total_notes || Object.keys(DATA.photo_notes).length;
      const supTotal = st.total_supplemental || Object.values(DATA.supplemental).reduce((s, arr) => s + arr.length, 0);
      const pubCities = DATA.albums.filter(a => a.status === "published" && a.type !== "COLLECTION").length;
      const stickerTotal = st.total_spots || Object.values(DATA.sketch_maps || {}).reduce((s, m) => s + (m.spots || []).length, 0);
      stats.innerHTML = `
        <div class="stat-box"><div class="stat-num">${photoTotal} + ${artTotal}</div><div class="stat-lbl">精修成片 + 穿插纸上变奏</div></div>
        <div class="stat-box"><div class="stat-num">${noteTotal} / ${stickerTotal}</div><div class="stat-lbl">维基考据档案 / 手绘手账地标</div></div>
        <div class="stat-box"><div class="stat-num">${pubCities} 座专辑 · ${supTotal} 辅角</div><div class="stat-lbl">横跨欧亚十七城 + 苍穹暗房</div></div>
      `;
    }
    const list = document.getElementById("aboutArchiveList");
    if (list) {
      list.innerHTML = DATA.albums.filter(a => a.type !== "COLLECTION").map(a => `
        <li>
          <a href="#album/${esc(a.slug)}">
            ${esc(a.title)} · ${esc(a.title_cn)}
            <span style="font-size:0.75rem;color:var(--subtle);font-weight:400;">(${a.photo_count} 帧)</span>
          </a>
        </li>
      `).join("");
    }
    renderAboutOpenSource(state.aboutOssCat || "all");
    startAboutMiniGlobe();
  }

  /* ==================== CHROMATIC SPECTRUM EXPLORER (CROSS-CITY OKLCH GALLERY) ==================== */
  const CHROMATIC_PALETTES = [
    { id: "vermilion", cn: "宫墙朱红", en: "Vermilion", dot: "#b22c2a", sub: "朱檐绯霞 · 陶土红墙" },
    { id: "amber",     cn: "安达卢西亚暖金", en: "Amber",     dot: "#c98838", sub: "古建木梁 · 南欧暖阳" },
    { id: "celadon",   cn: "汝窑天青", en: "Celadon",   dot: "#5a8775", sub: "苍松碧瓦 · 苔色松绿" },
    { id: "azure",     cn: "大西洋雾蓝", en: "Azure",     dot: "#4882a8", sub: "冰雪长空 · 航展湛蓝" },
    { id: "indigo",    cn: "午夜靛蓝", en: "Indigo",    dot: "#2f3b68", sub: "夜幕苍穹 · 蓝调暗影" },
    { id: "silver",    cn: "银盐黑白", en: "Silver",    dot: "#52525b", sub: "富士 Acros+R · 极简素描" },
    { id: "spectrum",  cn: "全光谱彩虹", en: "Spectrum", dot: "conic-gradient(#b22c2a, #d98a36, #5a8775, #3d82b5, #313b73, #b22c2a)", sub: "按 OKLCh 连续色相排列全站实拍" },
  ];

  const CHROMATIC_LABEL_BY_ID = Object.create(null);
  CHROMATIC_PALETTES.forEach(p => { CHROMATIC_LABEL_BY_ID[p.id] = p; });

  function getChromaticFilteredPhotos(tag, region) {
    const reg = region || "all";
    const list = DATA.photos.filter(p => {
      const ci = CHROMA[p.id];
      if (!ci) return false;
      if (reg !== "all") {
        const alb = ALBUM_BY_SLUG[p.ch];
        const pReg = (alb && alb.region) || "Europe";
        if (pReg !== reg) return false;
      }
      if (tag === "spectrum") return true;
      return Array.isArray(ci.t) && ci.t.includes(tag);
    });

    if (tag === "spectrum") {
      // Continuous OKLCh hue rainbow (Red/Vermilion -> Amber -> Celadon -> Azure -> Indigo), then Silver by lightness
      list.sort((a, b) => {
        const ca = CHROMA[a.id];
        const cb = CHROMA[b.id];
        const aMono = ca.h < 0;
        const bMono = cb.h < 0;
        if (aMono !== bMono) return aMono ? 1 : -1;
        if (aMono) return (cb.l || 0) - (ca.l || 0);
        const ha = (ca.h + 335) % 360;
        const hb = (cb.h + 335) % 360;
        return ha - hb;
      });
    } else if (tag === "silver") {
      list.sort((a, b) => {
        const ca = CHROMA[a.id];
        const cb = CHROMA[b.id];
        const aPri = ca.t[0] === "silver" ? 0 : 1;
        const bPri = cb.t[0] === "silver" ? 0 : 1;
        if (aPri !== bPri) return aPri - bPri;
        return (ca.c || 0) - (cb.c || 0);
      });
    } else {
      list.sort((a, b) => {
        const ca = CHROMA[a.id];
        const cb = CHROMA[b.id];
        const aPri = ca.t[0] === tag ? 0 : 1;
        const bPri = cb.t[0] === tag ? 0 : 1;
        if (aPri !== bPri) return aPri - bPri;
        return (cb.c || 0) - (ca.c || 0);
      });
    }
    return list;
  }

  function renderChromaticView() {
    document.documentElement.setAttribute("data-culture", "europe");
    document.documentElement.removeAttribute("data-album-slug");
    renderSidebar(null, "chromatic");

    const barEl = document.getElementById("chromaticPaletteBar");
    const countEl = document.getElementById("chromaticCountNote");
    const gridEl = document.getElementById("chromaticGrid");
    if (!barEl || !gridEl) return;

    if (!chromaticPhotosLoaded || !window.CHROMATIC_INDEX) {
      gridEl.innerHTML = '<div class="async-view-loading"><span>正在按需载入全站 552 帧 OKLCh 色彩光谱索引…</span></div>';
      ensureChromaticDataLoaded()
        .then(() => {
          if (state.route.view === "chromatic") renderChromaticView();
        })
        .catch(() => {
          gridEl.innerHTML = '<div class="async-view-loading"><span>色彩索引加载受阻</span><button type="button" class="async-retry-btn" id="retryChromaBtn">点击重试</button></div>';
          const rb = document.getElementById("retryChromaBtn");
          if (rb) rb.addEventListener("click", () => { chromaDataPromise = null; renderChromaticView(); });
        });
      return;
    }

    const reg = state.chromaticRegion || "all";
    const activeTag = state.chromaticTag || "vermilion";

    barEl.innerHTML = CHROMATIC_PALETTES.map(pal => {
      const cnt = getChromaticFilteredPhotos(pal.id, reg).length;
      const isAct = pal.id === activeTag;
      const isGrad = pal.dot.startsWith("conic-");
      const dotStyle = isGrad ? `background:${pal.dot};` : `background-color:${pal.dot};`;
      return `
        <button type="button" class="chroma-pill ${isAct ? "is-active" : ""}" data-chroma-tag="${esc(pal.id)}" role="tab" aria-selected="${isAct ? "true" : "false"}">
          <span class="chroma-pill-dot" style="${dotStyle}"></span>
          <span class="chroma-pill-text">
            <strong>${esc(pal.cn)}</strong>
            <small>${esc(pal.en)}</small>
          </span>
          <span class="chroma-pill-cnt">${cnt}</span>
        </button>
      `;
    }).join("");

    document.querySelectorAll("#chromaticRegionTabs [data-cr-region]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-cr-region") === reg);
    });

    const matched = getChromaticFilteredPhotos(activeTag, reg);
    const palMeta = CHROMATIC_LABEL_BY_ID[activeTag] || CHROMATIC_PALETTES[0];
    const citySet = new Set(matched.map(p => p.ch));

    if (countEl) {
      countEl.textContent = `${palMeta.cn} · ${palMeta.sub} · 共 ${matched.length} 帧，跨越 ${citySet.size} 座城`;
    }

    // Build Lightbox sequence for current chromatic selection
    state.lbItems = matched.map(p => ({
      src: p.web_rel,
      thumbSrc: p.thumb_rel || "",
      title: `${p.title} · ${p.cn}`,
      meta: `${p.exif_str} · ${p.filter_label}`,
      photoId: p.id
    }));

    const limit = Math.max(72, state.chromaticLimit || 72);
    const shown = matched.slice(0, limit);
    const remain = matched.length - shown.length;

    const cardsHtml = shown.map((p, idx) => {
      const alb = ALBUM_BY_SLUG[p.ch];
      const cityLabel = alb ? (alb.title_cn || alb.title) : p.ch;
      const ci = CHROMA[p.id];
      const swHtml = (ci && ci.p ? ci.p : []).map(hex =>
        `<span class="chroma-sw" style="background:${esc(hex)}" title="${esc(hex)}"></span>`
      ).join("");
      const loadAttr = idx >= 12 ? 'loading="lazy" decoding="async"' : 'decoding="async"';

      return `
        <article class="chroma-card">
          <div class="chroma-media" data-lb-idx="${idx}">
            <img src="${esc(p.thumb_rel || p.web_rel)}" alt="${esc(p.title)} — ${esc(p.cn)}" ${loadAttr} onerror="window.__retryImg(this, '${esc(p.web_rel)}')" />
            <a href="#album/${esc(p.ch)}" class="chroma-city-tag" data-stop-prop="1">${esc(cityLabel)}</a>
          </div>
          <div class="chroma-swatch-bar" aria-label="本帧 5 色胶片色板">${swHtml}</div>
          <div class="chroma-meta">
            <div class="chroma-meta-txt">
              <div class="chroma-cn" title="${esc(p.title)} · ${esc(p.cn)}">${esc(p.cn || p.title)}</div>
              <div class="chroma-filter">${esc(p.filter_label || "")}</div>
            </div>
            <button type="button" class="chroma-pc-btn" data-open-postcard="${esc(p.id)}" title="用本帧制作明信片 / EXIF 展框">&#9993;</button>
          </div>
        </article>
      `;
    }).join("");

    const moreHtml = remain > 0 ? `
      <div class="chroma-more-wrap">
        <button type="button" class="chroma-more-btn" data-chroma-more="1">展开剩余 ${remain} 帧同色系影像 &darr;</button>
      </div>
    ` : "";

    gridEl.innerHTML = matched.length
      ? `<div class="chromatic-masonry">${cardsHtml}</div>${moreHtml}`
      : `<div class="chroma-empty">当前区域下暂无「${esc(palMeta.cn)}」主色调作品，试试切换到「全部欧亚」。</div>`;
  }

  /* ==================== DEEP ENCYCLOPEDIC FIELD ARCHIVE DRAWER ==================== */
  function openDrawer(photoId) {
    const resolved = resolveNoteEntry(photoId);
    if (!resolved) {
      const p = PHOTO_BY_ID[photoId];
      if (p && p.ch && !LOADED_ALBUMS.has(p.ch)) {
        ensureAlbumLoaded(p.ch).then(() => openDrawer(photoId)).catch(() => {});
      }
      return;
    }
    const { note, noteKey, isAssoc } = resolved;
    const photo = PHOTO_BY_ID[photoId] || PHOTO_BY_ID[noteKey];

    state.drawerPhotoId = photoId;
    const backdrop = document.getElementById("drawerBackdrop");
    const drawer = document.getElementById("fieldDrawer");
    const catEl = document.getElementById("drawerCat");
    const bodyEl = document.getElementById("drawerBody");

    catEl.textContent = `FIELD ARCHIVE · ${note.cat || "STUDY"}`;

    const specsHtml = (note.specs || []).map(([k, v]) => `
      <div class="dr-spec-cell">
        <div class="dr-spec-k">${esc(k)}</div>
        <div class="dr-spec-v">${esc(v)}</div>
      </div>
    `).join("");

    const sectionsHtml = (note.sections && note.sections.length)
      ? note.sections.map(([heading, para]) => `
          <div class="dr-sec">
            <h4>${esc(heading)}</h4>
            <p>${formatRichText(para)}</p>
          </div>
        `).join("")
      : `<div class="dr-sec"><p>${formatRichText(note.body || "")}</p></div>`;

    const lm = LANDMARK_BY_ID[photoId] || LANDMARK_BY_ID[noteKey];
    const sups = DATA.supplemental[photoId] || DATA.supplemental[noteKey] || [];

    // Locate matching sketchbook map spot (works for photographed, associative & extended landmarks!)
    let matchedJournalRef = null;
    if (DATA.sketch_maps) {
      for (const [chKey, sm] of Object.entries(DATA.sketch_maps)) {
        const sp = (sm.spots || []).find(
          s => s.drawer_id === photoId || s.drawer_id === noteKey || s.primary_photo === photoId || (s.photo_ids || []).includes(photoId)
        );
        if (sp) {
          matchedJournalRef = { slug: chKey, spot: sp };
          break;
        }
      }
    }

    const supHtml = sups.length ? `
      <div class="dr-sup-wrap">
        <div class="dr-sup-head">MULTI-ANGLE SUPPLEMENTAL PLATES · 同地标/机型多视角补充底片 (${sups.length})</div>
        <div class="dr-sup-grid">
          ${sups.map((s, idx) => `
            <div class="dr-sup-card" data-sup-idx="${idx}">
              <img src="assets/sup/${esc(s.id)}.webp" alt="${esc(s.caption)}" loading="lazy" />
              <div class="dr-sup-cap">${esc(s.caption)}</div>
            </div>
          `).join("")}
        </div>
      </div>
    ` : "";

    const wikiSources = note.wiki_sources || [];
    const wikiHtml = wikiSources.length ? `
      <div class="dr-wiki-box">
        <div class="dr-wiki-head">WIKIPEDIA REFERENCE &amp; ATTRIBUTION &middot; 百科考据出处</div>
        <div class="dr-wiki-links">
          ${wikiSources.map(w => `
            <a class="dr-wiki-link" href="${esc(w.url)}" target="_blank" rel="noopener noreferrer">${esc(w.title)} &nearr;</a>
          `).join("")}
        </div>
        <div class="dr-wiki-license">建筑参数与历史年表经维基百科公开词条交叉核校，遵循 CC BY-SA 4.0 协议署名引用。</div>
      </div>
    ` : "";

    const heroVisualHtml = photo ? `
      <div class="dr-hero-thumb" id="drawerMainPhoto">
        <img src="${esc(photo.web_rel)}" alt="${esc(photo.title)}" loading="lazy" decoding="async" onerror="window.__retryImg(this)" />
      </div>
    ` : (note.wiki_photo ? `
      <figure class="dr-wiki-photo-hero" id="drawerWikiPhoto">
        <img src="${esc(note.wiki_photo.rel)}" alt="${esc(note.title)}" loading="lazy" decoding="async" onerror="window.__retryImg(this)" />
        <figcaption class="dr-wiki-photo-credit">
          <span>百科实景参考 &middot; 摄影：</span>
          <a href="${esc(note.wiki_photo.desc_url)}" target="_blank" rel="noopener noreferrer">${esc(note.wiki_photo.artist)}（Wikimedia Commons）</a>
          <span>&middot;</span>
          <a href="${esc(note.wiki_photo.license_url)}" target="_blank" rel="noopener noreferrer">${esc(note.wiki_photo.license)}</a>
        </figcaption>
      </figure>
    ` : (note.sticker_rel ? `
      <div class="dr-sticker-hero">
        <img src="${esc(note.sticker_rel)}" alt="${esc(note.title)}" loading="lazy" decoding="async" onerror="window.__retryImg(this)" />
        <span class="dr-sticker-cap">CITY ATLAS EXTENDED LANDMARK &middot; 城市延伸手账地标</span>
      </div>
    ` : ""));

    const pq = note.poetry_quote;
    const pqText = pq ? String(pq.quote || pq.text || pq.lines || "").trim() : "";
    const pqSrc = pq ? String(pq.source || pq.citation || pq.cite || pq.author || "").trim() : "";
    const poemHtml = pqText ? `
      <blockquote class="dr-poem-card">
        <div class="dr-poem-text">「${esc(pqText)}」</div>
        ${pqSrc ? `<div class="dr-poem-src">—— ${esc(pqSrc)}</div>` : ""}
      </blockquote>
    ` : "";

    const timelineHtml = (note.timeline && note.timeline.length) ? `
      <div class="dr-timeline-wrap">
        <div class="dr-block-head">HISTORICAL CHRONOLOGY &middot; 历代兴废时间轴</div>
        <ol class="dr-timeline">
          ${note.timeline.map(([yr, ev]) => `
            <li class="dr-tl-item">
              <span class="dr-tl-yr">${esc(yr)}</span>
              <span class="dr-tl-ev">${esc(ev)}</span>
            </li>
          `).join("")}
        </ol>
      </div>
    ` : "";

    const wikiDigest = note.wiki_digest || [];
    const digestHtml = wikiDigest.length ? `
      <div class="dr-digest-wrap">
        <div class="dr-block-head">ENCYCLOPEDIC DIGEST &middot; 维基百科深度考据归纳 (${wikiDigest.length} 节)</div>
        ${wikiDigest.map((sec, idx) => {
          const parasHtml = String(sec.body || "")
            .split(/\n+/)
            .filter(Boolean)
            .map(p => `<p>${esc(p)}</p>`)
            .join("");
          return `
            <details class="dr-digest-fold" ${idx < 2 ? "open" : ""}>
              <summary class="dr-digest-sum">
                <span class="dr-digest-title">${esc(sec.heading)}</span>
                <span class="dr-digest-lang">${sec.lang === "en" ? "EN" : "ZH"}</span>
              </summary>
              <div class="dr-digest-body">${parasHtml}</div>
            </details>
          `;
        }).join("")}
      </div>
    ` : "";

    bodyEl.innerHTML = `
      <h2 class="dr-title" id="drawerTitle">${esc(note.title)}</h2>
      <div class="dr-sub">${esc(note.sub || "")}</div>
      ${heroVisualHtml}
      <div class="dr-actions">
        ${photo ? `<button type="button" class="dr-action-btn" id="drawerZoomMain">放大主图 View Full Frame</button>` : ""}
        ${matchedJournalRef ? `<button type="button" class="dr-action-btn" id="drawerLocateMap">在手账地图中定位 (${Math.abs(matchedJournalRef.spot.lat).toFixed(3)}°${matchedJournalRef.spot.lat >= 0 ? "N" : "S"})</button>` : ""}
      </div>
      <div class="dr-specs">${specsHtml}</div>
      ${poemHtml}
      <div class="dr-sections">${sectionsHtml}</div>
      ${note.link_hint ? `<div class="dr-hint">${esc(note.link_hint)}</div>` : ""}
      ${timelineHtml}
      ${digestHtml}
      ${supHtml}
      ${wikiHtml}
    `;

    // Bind main photo & supplemental photo lightbox clicks inside drawer
    const openMain = () => {
      if (!photo) return;
      openLightboxCustom([{
        src: photo.web_rel,
        thumbSrc: photo.thumb_rel || "",
        title: `${photo.title} · ${photo.cn}`,
        meta: `${photo.exif_str} · ${photo.filter_label}`,
        photoId: photo.id
      }], 0);
    };
    const heroThumb = document.getElementById("drawerMainPhoto");
    const zoomBtn = document.getElementById("drawerZoomMain");
    if (heroThumb) heroThumb.addEventListener("click", openMain);
    if (zoomBtn) zoomBtn.addEventListener("click", openMain);

    const wikiPhotoEl = document.getElementById("drawerWikiPhoto");
    if (wikiPhotoEl && note.wiki_photo) {
      const wImg = wikiPhotoEl.querySelector("img");
      if (wImg) {
        wImg.addEventListener("click", () => {
          openLightboxCustom([{
            src: note.wiki_photo.rel,
            title: note.title,
            meta: `百科实景参考 · 摄影：${note.wiki_photo.artist}（Wikimedia Commons） · ${note.wiki_photo.license}`,
            photoId: null
          }], 0);
        });
      }
    }

    const locBtn = document.getElementById("drawerLocateMap");
    if (locBtn && matchedJournalRef) {
      locBtn.addEventListener("click", () => {
        closeDrawer();
        const targetSlug = matchedJournalRef.slug;
        const targetSpotId = matchedJournalRef.spot.id;
        const focusSpot = () => {
          const box = document.getElementById("albumJournalBox");
          if (box) box.scrollIntoView({ behavior: "smooth", block: "center" });
          selectJournalSpot(targetSlug, targetSpotId, true);
        };
        if (state.route.view !== "album" || state.route.slug !== targetSlug) {
          location.hash = `#album/${targetSlug}`;
          setTimeout(focusSpot, 280);
        } else {
          focusSpot();
        }
      });
    }

    bodyEl.querySelectorAll("[data-sup-idx]").forEach(card => {
      card.addEventListener("click", () => {
        const idx = Number(card.getAttribute("data-sup-idx"));
        const items = sups.map(s => ({
          src: `assets/sup/${s.id}.webp`,
          title: `${note.pill || note.title} · 补充视角`,
          meta: s.caption,
          photoId: photoId
        }));
        openLightboxCustom(items, idx);
      });
    });

    backdrop.hidden = false;
    drawer.hidden = false;
    bodyEl.scrollTop = 0;
    syncModalClass();
  }

  function closeDrawer() {
    document.getElementById("drawerBackdrop").hidden = true;
    document.getElementById("fieldDrawer").hidden = true;
    state.drawerPhotoId = null;
    syncModalClass();
  }

  /* ==================== BRIGHT PHOTOSWIPE-STYLE LIGHTBOX ==================== */
  let activeLbList = [];
  let lbLoadSeq = 0;

  function canPrefetchAdjacentHd() {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!conn) return true;
    if (conn.saveData) return false;
    if (conn.effectiveType && conn.effectiveType !== "4g") return false;
    return true;
  }

  function prefetchAdjacentLightboxHd() {
    if (!activeLbList.length || activeLbList.length <= 1 || !canPrefetchAdjacentHd()) return;
    [-1, 1].forEach(delta => {
      const nxt = activeLbList[(state.lbIndex + delta + activeLbList.length) % activeLbList.length];
      if (nxt && nxt.src) {
        const pre = new Image();
        pre.decoding = "async";
        pre.src = nxt.src;
      }
    });
  }

  function openLightboxCustom(list, index) {
    if (!list || !list.length) return;
    activeLbList = list;
    state.lbIndex = Math.max(0, Math.min(index, list.length - 1));
    updateLightboxUI();
    document.getElementById("lightbox").hidden = false;
    syncModalClass();
  }

  function updateLightboxUI() {
    const item = activeLbList[state.lbIndex];
    if (!item) return;
    const imgEl = document.getElementById("lbImg");
    const mySeq = ++lbLoadSeq;
    imgEl.alt = item.title || "";
    imgEl.removeAttribute("data-orig-src");
    imgEl.removeAttribute("data-retry");

    if (item.thumbSrc && item.thumbSrc !== item.src && imgEl.getAttribute("data-hd-loaded") !== item.src) {
      // P1-9: Show cached thumbnail instantaneously, decode full-res HD off-thread, then swap seamlessly
      imgEl.classList.add("is-hd-loading");
      imgEl.src = item.thumbSrc;
      const hd = new Image();
      hd.decoding = "async";
      hd.src = item.src;
      const applyHd = () => {
        if (mySeq !== lbLoadSeq) return;
        imgEl.setAttribute("data-hd-loaded", item.src);
        imgEl.src = item.src;
        imgEl.classList.remove("is-hd-loading");
        prefetchAdjacentLightboxHd();
      };
      if (typeof hd.decode === "function") {
        hd.decode().then(applyHd).catch(() => {
          if (mySeq !== lbLoadSeq) return;
          imgEl.setAttribute("data-hd-loaded", item.src);
          imgEl.src = item.src;
          imgEl.classList.remove("is-hd-loading");
        });
      } else {
        hd.onload = applyHd;
        hd.onerror = () => {
          if (mySeq !== lbLoadSeq) return;
          imgEl.setAttribute("data-hd-loaded", item.src);
          imgEl.src = item.src;
          imgEl.classList.remove("is-hd-loading");
        };
      }
    } else {
      imgEl.setAttribute("data-hd-loaded", item.src);
      imgEl.classList.remove("is-hd-loading");
      if (imgEl.getAttribute("src") !== item.src) imgEl.src = item.src;
      prefetchAdjacentLightboxHd();
    }

    document.getElementById("lbTitle").textContent = item.title || "";
    document.getElementById("lbMeta").textContent = item.meta || "";
    document.getElementById("lbCounter").textContent = `${state.lbIndex + 1} / ${activeLbList.length}`;
    document.getElementById("lbOpenOrig").href = item.src;

    const archBtn = document.getElementById("lbArchiveBtn");
    const hasNote = item.photoId && !!resolveNoteEntry(item.photoId);
    archBtn.hidden = !hasNote;
    if (!hasNote && item.photoId) {
      const pRef = PHOTO_BY_ID[item.photoId];
      if (pRef && pRef.ch && !LOADED_ALBUMS.has(pRef.ch)) {
        const curId = item.photoId;
        ensureAlbumLoaded(pRef.ch).then(() => {
          const curItem = activeLbList[state.lbIndex];
          if (!document.getElementById("lightbox").hidden && curItem && curItem.photoId === curId && resolveNoteEntry(curId)) {
            archBtn.hidden = false;
          }
        }).catch(() => {});
      }
    }
    archBtn.onclick = () => {
      closeLightbox();
      if (item.photoId) openDrawer(item.photoId);
    };

    const pcBtn = document.getElementById("lbPostcardBtn");
    if (pcBtn) {
      pcBtn.onclick = () => openPostcardStudio(item);
    }

    // 5-Color Film Palette Swatch Strip inside Lightbox (loads chromatic_index.js on demand if needed)
    const swStrip = document.getElementById("lbSwatchStrip");
    if (swStrip) {
      if (item.photoId && !window.CHROMATIC_INDEX) {
        const curId = item.photoId;
        ensureChromaticIndexLoaded().then(() => {
          const curItem = activeLbList[state.lbIndex];
          if (!document.getElementById("lightbox").hidden && curItem && curItem.photoId === curId) {
            updateLightboxUI();
          }
        }).catch(() => {});
      }
      const ci = item.photoId ? CHROMA[item.photoId] : null;
      if (ci && ci.p && ci.p.length) {
        const primaryTag = (ci.t && ci.t[0]) || "spectrum";
        const palInfo = CHROMATIC_LABEL_BY_ID[primaryTag];
        const chips = ci.p.map(hex => `
          <button type="button" class="lb-sw-chip" data-copy-hex="${esc(hex)}" title="点击复制色值 ${esc(hex)}">
            <i style="background:${esc(hex)}"></i>
            <span>${esc(hex.toUpperCase())}</span>
          </button>
        `).join("");
        const jumpHtml = palInfo ? `
          <button type="button" class="lb-sw-jump" data-lb-jump-chroma="${esc(primaryTag)}" title="前往色彩光谱漫游查看全站同色系照片">
            同色系 &middot; ${esc(palInfo.cn)} &rarr;
          </button>
        ` : "";
        swStrip.innerHTML = `${chips}${jumpHtml}<span class="lb-sw-toast" id="lbSwToast"></span>`;
        swStrip.hidden = false;
      } else {
        swStrip.innerHTML = "";
        swStrip.hidden = true;
      }
    }
  }

  function closeLightbox() {
    document.getElementById("lightbox").hidden = true;
    syncModalClass();
  }

  function stepLightbox(delta) {
    if (!activeLbList.length) return;
    state.lbIndex = (state.lbIndex + delta + activeLbList.length) % activeLbList.length;
    updateLightboxUI();
  }

  /* ==================== TRAVEL POSTCARD & EXIF GALLERY FRAME STUDIO (HTML5 CANVAS) ==================== */
  const pcState = {
    tpl: "postcard",       // 'postcard' | 'gallery' | 'polaroid'
    paper: "warm",         // 'warm' | 'white' | 'dark'
    msg: "",
    defaultMsg: "",
    stickerId: "",
    postmark: true,
    palette: true,
    exif: true,
    item: null,
    photo: null,
    album: null,
    spot: null,
    stickers: [],
  };
  const pcImgCache = new Map();
  let pcRenderSeq = 0;

  function loadCanvasImage(src) {
    if (!src) return Promise.resolve(null);
    if (pcImgCache.has(src)) {
      const cached = pcImgCache.get(src);
      if (cached && cached.complete && cached.naturalWidth > 0) {
        return Promise.resolve(cached);
      }
    }
    return new Promise(resolve => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        pcImgCache.set(src, img);
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function findStickersForPhoto(photo) {
    if (!photo || !DATA.sketch_maps) return { matched: null, list: [] };
    const smap = DATA.sketch_maps[photo.ch];
    if (!smap || !smap.spots || !smap.spots.length) return { matched: null, list: [] };
    let matched = smap.spots.find(s => s.primary_photo === photo.id || (s.photo_ids || []).includes(photo.id)) || smap.spots[0];
    const list = [matched, ...smap.spots.filter(s => s.id !== matched.id)].slice(0, 7);
    return { matched, list };
  }

  function getDefaultPostcardNote(photo, item) {
    if (photo && photo.cn_overlay && photo.cn_overlay.verse) {
      const col = photo.cn_overlay.colophon ? ` —— ${photo.cn_overlay.colophon}` : "";
      return `${photo.cn_overlay.verse}${col}`;
    }
    if (photo && photo.mag_overlay && photo.mag_overlay.verse) {
      return photo.mag_overlay.verse;
    }
    if (photo) {
      const res = resolveNoteEntry(photo.id);
      const pq = res && res.note && res.note.poetry_quote;
      if (pq) {
        const q = String(pq.quote || pq.text || pq.lines || "").trim();
        const s = String(pq.source || pq.citation || pq.author || "").trim();
        if (q) return s ? `${q} —— ${s}` : q;
      }
      if (photo.note) {
        const first = String(photo.note).split(/[。！？]/)[0].trim();
        return first.length > 52 ? first.slice(0, 50) + "…" : first;
      }
    }
    return item && item.meta ? "" : "";
  }

  function wrapCanvasLines(ctx, text, maxWidth, maxLines) {
    const raw = String(text || "").trim();
    if (!raw) return [];
    const lines = [];
    const paragraphs = raw.split(/\r?\n/);
    for (let p = 0; p < paragraphs.length; p++) {
      const chars = Array.from(paragraphs[p].trim());
      if (!chars.length) continue;
      let cur = "";
      for (let i = 0; i < chars.length; i++) {
        const ch = chars[i];
        const test = cur + ch;
        if (ctx.measureText(test).width > maxWidth && cur.length > 0) {
          lines.push(cur.trim());
          cur = ch === " " ? "" : ch;
          if (lines.length >= maxLines) break;
        } else {
          cur = test;
        }
      }
      if (cur.trim() && lines.length < maxLines) {
        lines.push(cur.trim());
      }
      if (lines.length >= maxLines) break;
    }
    if (lines.length === maxLines) {
      const joined = lines.join("");
      const cleanRaw = raw.replace(/\s+/g, "");
      if (joined.replace(/\s+/g, "").length < cleanRaw.length) {
        const last = lines[maxLines - 1];
        lines[maxLines - 1] = last.length > 1 ? last.slice(0, -1) + "…" : last + "…";
      }
    }
    return lines;
  }

  function drawPaperBackdrop(ctx, W, H, paper) {
    const palettes = {
      warm:  { bg: "#f6f1e6", card: "#fbf8f1", ink: "#1b1815", ink2: "#50483e", muted: "#857a6b", rule: "#dcd2bf", accent: "#b22c2a", grain: "rgba(92,72,48,0.032)" },
      white: { bg: "#ffffff", card: "#fafafa", ink: "#111827", ink2: "#374151", muted: "#6b7280", rule: "#e5e7eb", accent: "#b91c1c", grain: "rgba(15,23,42,0.014)" },
      dark:  { bg: "#11131a", card: "#181c26", ink: "#f3f1eb", ink2: "#cbd5e1", muted: "#8a94a8", rule: "rgba(255,255,255,0.14)", accent: "#e07a5f", grain: "rgba(255,255,255,0.02)" },
    };
    const pal = palettes[paper] || palettes.warm;
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle organic cotton-paper micro-fiber grain (deterministic, fast)
    ctx.fillStyle = pal.grain;
    let seed = 4219;
    const count = paper === "warm" ? 1600 : 650;
    for (let i = 0; i < count; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const gx = (seed % W);
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const gy = (seed % H);
      ctx.fillRect(gx, gy, 2, 2);
    }
    return pal;
  }

  function drawPostageStamp(ctx, stickerImg, x, y, w, h, pal) {
    ctx.save();
    // Perforated scalloped postage stamp silhouette
    ctx.fillStyle = pal.bg === "#11131a" ? "#f5f0e4" : "#ffffff";
    ctx.shadowColor = "rgba(15, 23, 42, 0.14)";
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    ctx.fillRect(x, y, w, h);
    ctx.shadowColor = "transparent";

    // Perforation edge punches matching outer paper color
    ctx.fillStyle = pal.bg;
    const step = 14;
    const rad = 4.2;
    for (let px = x + step / 2; px < x + w; px += step) {
      ctx.beginPath(); ctx.arc(px, y, rad, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(px, y + h, rad, 0, Math.PI * 2); ctx.fill();
    }
    for (let py = y + step / 2; py < y + h; py += step) {
      ctx.beginPath(); ctx.arc(x, py, rad, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + w, py, rad, 0, Math.PI * 2); ctx.fill();
    }

    // Inner hairline frame
    ctx.strokeStyle = "rgba(130, 118, 102, 0.35)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(x + 9, y + 9, w - 18, h - 18);

    // Watercolor landmark sticker centered inside stamp
    if (stickerImg && stickerImg.naturalWidth > 0) {
      const pad = 16;
      const boxW = w - pad * 2;
      const boxH = h - pad * 2 - 14;
      const sc = Math.min(boxW / stickerImg.naturalWidth, boxH / stickerImg.naturalHeight);
      const dw = stickerImg.naturalWidth * sc;
      const dh = stickerImg.naturalHeight * sc;
      ctx.drawImage(stickerImg, x + (w - dw) / 2, y + 12 + (boxH - dh) / 2, dw, dh);
    }

    ctx.fillStyle = "#6e6255";
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "center";
    ctx.fillText("QZL AIR MAIL · POST", x + w / 2, y + h - 12);
    ctx.restore();
  }

  function drawVectorPostmark(ctx, cx, cy, radius, cityEn, coordsText, dateText, color) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.19);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.78;

    // Wavy cancellation lines to the left of the circular stamp
    ctx.lineWidth = 1.6;
    for (let row = -1; row <= 1; row++) {
      ctx.beginPath();
      const yy = row * 12;
      ctx.moveTo(-radius - 58, yy);
      for (let seg = 0; seg < 4; seg++) {
        const sx = -radius - 58 + seg * 14;
        ctx.quadraticCurveTo(sx + 7, yy + (seg % 2 === 0 ? -4 : 4), sx + 14, yy);
      }
      ctx.stroke();
    }

    // Outer & inner concentric postmark rings
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.arc(0, 0, radius - 7, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);

    // Horizontal date band inside postmark
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-radius + 11, -14); ctx.lineTo(radius - 11, -14);
    ctx.moveTo(-radius + 11, 15); ctx.lineTo(radius - 11, 15);
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '700 13px "TASA Orbiter", sans-serif';
    ctx.fillText(String(cityEn || "ARCHIVE").toUpperCase().slice(0, 14), 0, -25);

    ctx.font = '700 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(String(dateText || "2026").slice(0, 14), 0, 1);

    ctx.font = '600 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(String(coordsText || "QZL ARCHIVE").slice(0, 19), 0, 27);

    ctx.restore();
  }

  function drawSwatchesRow(ctx, swatches, x, y, dotR, gap, showHex, pal) {
    if (!swatches || !swatches.length) return;
    ctx.save();
    let curX = x;
    swatches.slice(0, 5).forEach(hex => {
      ctx.fillStyle = hex;
      ctx.beginPath();
      ctx.arc(curX + dotR, y, dotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = pal.rule;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      if (showHex) {
        ctx.fillStyle = pal.muted;
        ctx.font = '500 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(hex.toUpperCase(), curX + dotR * 2 + 6, y + 1);
        curX += dotR * 2 + 68;
      } else {
        curX += dotR * 2 + gap;
      }
    });
    ctx.restore();
  }

  function getPostcardMetaInfo() {
    const ph = pcState.photo;
    const alb = pcState.album;
    const sp = pcState.spot;
    const titleEn = ph ? ph.title : String((pcState.item && pcState.item.title) || "Visual Archive").split("·")[0].trim();
    const titleCn = ph ? ph.cn : String((pcState.item && pcState.item.title) || "").split("·").slice(1).join("·").trim();
    const cityEn = alb ? alb.title : "QZL ARCHIVE";
    const cityCn = alb ? alb.title_cn : "";
    const lat = sp && typeof sp.lat === "number" ? sp.lat : (alb && typeof alb.lat === "number" ? alb.lat : null);
    const lon = sp && typeof sp.lon === "number" ? sp.lon : (alb && typeof alb.lng === "number" ? alb.lng : null);
    const coordsShort = (lat != null && lon != null)
      ? `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? "N" : "S"} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? "E" : "W"}`
      : "EURASIA ARCHIVE";
    const dateStr = (ph && ph.exif_str && (ph.exif_str.match(/\d{4}-\d{2}-\d{2}/) || [])[0]) || (alb && alb.date) || "2026";
    const exifLine = ph ? `${ph.exif_str}  ·  ${ph.filter_label}` : ((pcState.item && pcState.item.meta) || "");
    const ci = ph ? CHROMA[ph.id] : null;
    const swatches = (ci && ci.p) ? ci.p : [];
    return { titleEn, titleCn, cityEn, cityCn, coordsShort, dateStr, exifLine, swatches };
  }

  async function renderPostcardCanvas() {
    const canvas = document.getElementById("pcCanvas");
    if (!canvas || !pcState.item) return;
    const seqId = ++pcRenderSeq;

    const mainSrc = pcState.item.src;
    const stickerSrc = pcState.stickerId ? `assets/stickers/${pcState.stickerId}.webp` : "";

    const [mainImg, stickerImg] = await Promise.all([
      loadCanvasImage(mainSrc),
      stickerSrc ? loadCanvasImage(stickerSrc) : Promise.resolve(null),
    ]);
    if (seqId !== pcRenderSeq) return; // superseded by newer render

    const info = getPostcardMetaInfo();
    const ctx = canvas.getContext("2d");
    const aspect = (mainImg && mainImg.naturalWidth && mainImg.naturalHeight)
      ? (mainImg.naturalHeight / mainImg.naturalWidth)
      : 0.67;

    if (pcState.tpl === "gallery") {
      // ---- TEMPLATE 2: GALLERY EXIF FRAME (Leica / FocaFrame Museum Style) ----
      const W = 1200;
      const pad = 74;
      const photoW = W - pad * 2;
      const photoH = Math.round(Math.max(540, Math.min(960, photoW * aspect)));
      const hasMsg = Boolean(pcState.msg.trim());
      const footerH = hasMsg ? 350 : 292;
      const H = pad + photoH + footerH;
      canvas.width = W;
      canvas.height = H;

      const pal = drawPaperBackdrop(ctx, W, H, pcState.paper);

      // Subtle museum mat border
      ctx.strokeStyle = pal.rule;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(26, 26, W - 52, H - 52);

      // Draw photo centered with true natural aspect (zero distortion!)
      if (mainImg) {
        ctx.save();
        ctx.shadowColor = pcState.paper === "dark" ? "rgba(0,0,0,0.5)" : "rgba(15,23,42,0.14)";
        ctx.shadowBlur = 24;
        ctx.shadowOffsetY = 8;
        ctx.fillStyle = "#000";
        ctx.fillRect(pad, pad, photoW, photoH);
        ctx.restore();

        const sc = Math.max(photoW / mainImg.naturalWidth, photoH / mainImg.naturalHeight);
        const sw = photoW / sc;
        const sh = photoH / sc;
        const sx = (mainImg.naturalWidth - sw) / 2;
        const sy = (mainImg.naturalHeight - sh) / 2;
        ctx.drawImage(mainImg, sx, sy, sw, sh, pad, pad, photoW, photoH);

        ctx.strokeStyle = pal.rule;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(pad, pad, photoW, photoH);
      }

      const fy = pad + photoH + 46;
      // Left: English serif title + Chinese title + note
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = pal.ink;
      ctx.font = 'italic 700 34px "Cormorant Garamond", Georgia, serif';
      ctx.fillText(info.titleEn.slice(0, 38), pad, fy);

      ctx.fillStyle = pal.ink2;
      ctx.font = '400 24px "QzlCalligraphy", "STXingkai", "STKaiti", serif';
      ctx.fillText(info.titleCn || info.cityCn, pad, fy + 38);

      if (hasMsg) {
        ctx.fillStyle = pal.muted;
        ctx.font = '400 18px Georgia, "Noto Serif SC", "Songti SC", serif';
        const lines = wrapCanvasLines(ctx, pcState.msg, 640, 2);
        lines.forEach((ln, idx) => ctx.fillText(ln, pad, fy + 76 + idx * 27));
      }

      // Right: Camera badge + EXIF + Coords
      ctx.textAlign = "right";
      if (pcState.exif) {
        ctx.fillStyle = pal.ink;
        ctx.font = '700 18px "TASA Orbiter", sans-serif';
        ctx.fillText("SONY α6700", W - pad, fy - 4);

        const parts = String(info.exifLine || "").replace(/Sony\s*[αa]6700\s*·?\s*/i, "").split("·").map(s => s.trim()).filter(Boolean);
        ctx.fillStyle = pal.ink2;
        ctx.font = '500 15px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.fillText(parts.slice(0, 4).join(" · "), W - pad, fy + 26);
        if (parts.length > 4) {
          ctx.fillStyle = pal.accent;
          ctx.font = '600 14px "TASA Orbiter", sans-serif';
          ctx.fillText(parts.slice(4).join(" · "), W - pad, fy + 52);
        }
      }

      // Bottom divider + Swatches + Postmark / Archive mark
      const by = H - 56;
      ctx.strokeStyle = pal.rule;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad, by - 28);
      ctx.lineTo(W - pad, by - 28);
      ctx.stroke();

      if (pcState.palette && info.swatches.length) {
        drawSwatchesRow(ctx, info.swatches, pad, by, 10, 12, true, pal);
      } else {
        ctx.textAlign = "left";
        ctx.fillStyle = pal.muted;
        ctx.font = '500 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.fillText(`${info.cityEn.toUpperCase()} · ${info.coordsShort}`, pad, by + 4);
      }

      ctx.textAlign = "right";
      ctx.fillStyle = pal.muted;
      ctx.font = '500 12.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillText(`${info.cityEn.toUpperCase()} · ${info.coordsShort} · QZL ARCHIVE`, W - pad, by + 4);

      if (pcState.postmark) {
        drawVectorPostmark(ctx, W - pad - 68, fy + 118, 44, info.cityEn, info.coordsShort, info.dateStr, pal.accent);
      }
      return;
    }

    if (pcState.tpl === "polaroid") {
      // ---- TEMPLATE 3: POLAROID DIARY (Instax Classic Instant Film) ----
      const W = 1120;
      const pad = 62;
      const photoW = W - pad * 2;
      const photoH = Math.round(Math.max(580, Math.min(920, photoW * aspect)));
      const chinH = 350;
      const H = pad + photoH + chinH;
      canvas.width = W;
      canvas.height = H;

      const pal = drawPaperBackdrop(ctx, W, H, pcState.paper);

      // Outer instant-film edge shadow frame
      ctx.strokeStyle = pal.rule;
      ctx.lineWidth = 2;
      ctx.strokeRect(18, 18, W - 36, H - 36);

      if (mainImg) {
        const sc = Math.max(photoW / mainImg.naturalWidth, photoH / mainImg.naturalHeight);
        const sw = photoW / sc;
        const sh = photoH / sc;
        const sx = (mainImg.naturalWidth - sw) / 2;
        const sy = (mainImg.naturalHeight - sh) / 2;
        ctx.drawImage(mainImg, sx, sy, sw, sh, pad, pad, photoW, photoH);

        // Classic recessed instant-film inner shadow frame
        ctx.strokeStyle = "rgba(0,0,0,0.22)";
        ctx.lineWidth = 3;
        ctx.strokeRect(pad + 1.5, pad + 1.5, photoW - 3, photoH - 3);
      }

      const cy = pad + photoH + 62;
      ctx.textAlign = "left";
      ctx.fillStyle = pal.ink;
      ctx.font = '400 40px "QzlCalligraphy", "STXingkai", "STKaiti", serif';
      ctx.fillText(info.titleCn || info.titleEn, pad + 6, cy);

      ctx.fillStyle = pal.muted;
      ctx.font = 'italic 600 22px "Cormorant Garamond", Georgia, serif';
      ctx.fillText(`${info.titleEn}  ·  ${info.cityCn || info.cityEn}`, pad + 8, cy + 36);

      if (pcState.msg.trim()) {
        ctx.fillStyle = pal.ink2;
        ctx.font = '400 22px "QzlCalligraphy", "STKaiti", Georgia, serif';
        const lines = wrapCanvasLines(ctx, pcState.msg, stickerImg ? 640 : 940, 2);
        lines.forEach((ln, idx) => ctx.fillText(ln, pad + 8, cy + 84 + idx * 34));
      }

      if (pcState.palette && info.swatches.length) {
        drawSwatchesRow(ctx, info.swatches, pad + 8, H - 72, 9, 10, false, pal);
      }

      ctx.fillStyle = pal.muted;
      ctx.font = '500 14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      const footText = pcState.exif
        ? `${info.dateStr}  ·  ${info.coordsShort}  ·  ${String(info.exifLine).split("·").slice(0, 3).join(" · ")}`
        : `${info.dateStr}  ·  ${info.coordsShort}  ·  QZL'S BLOG`;
      ctx.fillText(footText.slice(0, 74), pad + 8, H - 36);

      // Right corner tilted watercolor sticker + postmark
      if (stickerImg) {
        ctx.save();
        ctx.translate(W - pad - 92, pad + photoH + 178);
        ctx.rotate(0.06);
        drawPostageStamp(ctx, stickerImg, -78, -66, 156, 132, pal);
        ctx.restore();
      }
      if (pcState.postmark) {
        drawVectorPostmark(ctx, W - pad - (stickerImg ? 186 : 82), pad + photoH + 195, 50, info.cityEn, info.coordsShort, info.dateStr, pal.accent);
      }
      return;
    }

    // ---- TEMPLATE 1 (DEFAULT): TRAVEL POSTCARD WITH HAND-DRAWN WATERCOLOR STAMP & GPS POSTMARK ----
    const W = 1200;
    const pad = 54;
    const photoW = W - pad * 2;
    const photoH = Math.round(Math.max(580, Math.min(920, photoW * aspect)));
    const stationH = 446;
    const H = pad + photoH + stationH;
    canvas.width = W;
    canvas.height = H;

    const pal = drawPaperBackdrop(ctx, W, H, pcState.paper);

    // Outer archival stationery border & subtle corner ticks
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(22, 22, W - 44, H - 44);

    // Top-right micro "POST CARD · 行胜于言" header strip inside margin
    ctx.fillStyle = pal.muted;
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = "left";
    ctx.fillText(`POST CARD  ·  ${info.cityEn.toUpperCase()}  ·  ${info.coordsShort}`, pad, 42);
    ctx.textAlign = "right";
    ctx.fillText("QZL'S BLOG  ·  VISUAL FIELD ARCHIVE", W - pad, 42);

    // Main photograph frame
    if (mainImg) {
      const sc = Math.max(photoW / mainImg.naturalWidth, photoH / mainImg.naturalHeight);
      const sw = photoW / sc;
      const sh = photoH / sc;
      const sx = (mainImg.naturalWidth - sw) / 2;
      const sy = (mainImg.naturalHeight - sh) / 2;
      ctx.drawImage(mainImg, sx, sy, sw, sh, pad, pad, photoW, photoH);

      ctx.strokeStyle = pal.rule;
      ctx.lineWidth = 2;
      ctx.strokeRect(pad, pad, photoW, photoH);
    }

    const sy0 = pad + photoH + 46;
    // Vertical postcard divider line between Left message zone & Right stamp/postmark zone
    const divX = 772;
    ctx.save();
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(divX, sy0 - 14);
    ctx.lineTo(divX, H - 68);
    ctx.stroke();
    ctx.restore();

    // Left Zone: Title, Calligraphy, Poem / Note, 5-Color Swatches
    ctx.textAlign = "left";
    ctx.fillStyle = pal.ink;
    ctx.font = 'italic 700 36px "Cormorant Garamond", Georgia, serif';
    ctx.fillText(info.titleEn.slice(0, 34), pad, sy0 + 8);

    ctx.fillStyle = pal.ink2;
    ctx.font = '400 30px "QzlCalligraphy", "STXingkai", "STKaiti", serif';
    ctx.fillText(info.titleCn || info.cityCn, pad, sy0 + 52);

    // Cinnabar accent bar
    ctx.fillStyle = pal.accent;
    ctx.fillRect(pad, sy0 + 70, 56, 3);

    // Custom message / verified classical poem (ruled postcard lines!)
    const msgLines = wrapCanvasLines(ctx, pcState.msg || `${info.cityCn || info.cityEn}光影手记`, divX - pad - 34, 3);
    ctx.fillStyle = pal.ink2;
    ctx.font = '400 21px Georgia, "Noto Serif SC", "Songti SC", serif';
    for (let li = 0; li < 3; li++) {
      const ly = sy0 + 114 + li * 42;
      ctx.strokeStyle = pal.rule;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad, ly + 11);
      ctx.lineTo(divX - 30, ly + 11);
      ctx.stroke();
      if (msgLines[li]) {
        ctx.fillText(msgLines[li], pad, ly);
      }
    }

    if (pcState.palette && info.swatches.length) {
      drawSwatchesRow(ctx, info.swatches, pad, sy0 + 276, 10, 12, true, pal);
    }

    // Right Zone: Perforated Watercolor City Stamp + Overlapping Vector GPS Postmark
    const stampW = 196;
    const stampH = 166;
    const stampX = W - pad - stampW;
    const stampY = sy0 - 6;
    if (stickerImg) {
      drawPostageStamp(ctx, stickerImg, stampX, stampY, stampW, stampH, pal);
    } else {
      // Minimalist empty postage box when user chooses "无邮票"
      ctx.save();
      ctx.strokeStyle = pal.rule;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(stampX, stampY, stampW, stampH);
      ctx.fillStyle = pal.muted;
      ctx.font = '500 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = "center";
      ctx.fillText("POSTAGE STAMP", stampX + stampW / 2, stampY + stampH / 2 + 4);
      ctx.restore();
    }

    if (pcState.postmark) {
      drawVectorPostmark(ctx, stampX - 18, stampY + stampH - 12, 56, info.cityEn, info.coordsShort, info.dateStr, pal.accent);
    }

    // Right-bottom city colophon address lines
    ctx.textAlign = "right";
    ctx.fillStyle = pal.ink;
    ctx.font = '600 17px "TASA Orbiter", sans-serif';
    ctx.fillText(`${info.cityEn} · ${info.cityCn}`, W - pad, sy0 + 258);
    ctx.fillStyle = pal.muted;
    ctx.font = '500 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(`${info.coordsShort}  ·  ${info.dateStr}`, W - pad, sy0 + 284);

    // Bottom EXIF & Archive strip
    ctx.strokeStyle = pal.rule;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, H - 56);
    ctx.lineTo(W - pad, H - 56);
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = pal.muted;
    ctx.font = '500 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(pcState.exif ? info.exifLine.slice(0, 82) : "PHOTOGRAPHY & VISUAL FIELD ARCHIVE", pad, H - 32);

    ctx.textAlign = "right";
    ctx.fillStyle = pal.accent;
    ctx.font = '600 13px "TASA Orbiter", sans-serif';
    ctx.fillText("qizl19.github.io/photos", W - pad, H - 32);
  }

  function renderPostcardStickerRow() {
    const row = document.getElementById("pcStickerRow");
    const grp = document.getElementById("pcStickerGroup");
    if (!row || !grp) return;
    const showGroup = pcState.tpl !== "gallery";
    grp.hidden = !showGroup;
    if (!showGroup) return;

    const btns = pcState.stickers.map(sp => `
      <button type="button" class="pc-sticker-btn ${pcState.stickerId === sp.id ? "is-active" : ""}" data-pc-sticker="${esc(sp.id)}" title="${esc(sp.name)}">
        <img src="assets/stickers/${esc(sp.id)}.webp" alt="${esc(sp.name)}" loading="lazy" decoding="async" onerror="window.__retryImg(this)" />
        <span>${esc(String(sp.name || "").split(/[·（(]/)[0].trim().slice(0, 6))}</span>
      </button>
    `).join("");

    row.innerHTML = `${btns}
      <button type="button" class="pc-sticker-btn pc-sticker-none ${!pcState.stickerId ? "is-active" : ""}" data-pc-sticker="">
        <span>无邮票</span>
      </button>
    `;
  }

  function openPostcardStudio(item) {
    if (!item || !item.src) return;
    const photo = item.photoId ? PHOTO_BY_ID[item.photoId] : null;
    const album = photo ? ALBUM_BY_SLUG[photo.ch] : null;
    const stInfo = findStickersForPhoto(photo);

    pcState.item = item;
    pcState.photo = photo;
    pcState.album = album;
    pcState.spot = stInfo.matched;
    pcState.stickers = stInfo.list;
    pcState.stickerId = stInfo.matched ? stInfo.matched.id : "";
    pcState.defaultMsg = getDefaultPostcardNote(photo, item);
    pcState.msg = pcState.defaultMsg;

    const msgInput = document.getElementById("pcMsgInput");
    if (msgInput) msgInput.value = pcState.msg;
    const statusEl = document.getElementById("pcStatusMsg");
    if (statusEl) statusEl.textContent = "";

    document.querySelectorAll("#pcTemplateBtns [data-pc-tpl]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-pc-tpl") === pcState.tpl);
    });
    document.querySelectorAll("#pcPaperBtns [data-pc-paper]").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-pc-paper") === pcState.paper);
    });
    const cbPost = document.getElementById("pcShowPostmark");
    const cbPal = document.getElementById("pcShowPalette");
    const cbExif = document.getElementById("pcShowExif");
    if (cbPost) cbPost.checked = pcState.postmark;
    if (cbPal) cbPal.checked = pcState.palette;
    if (cbExif) cbExif.checked = pcState.exif;

    renderPostcardStickerRow();
    const modal = document.getElementById("postcardModal");
    if (modal) modal.hidden = false;
    syncModalClass();
    renderPostcardCanvas();
    if (item.photoId && !window.CHROMATIC_INDEX) {
      ensureChromaticIndexLoaded().then(() => {
        if (modal && !modal.hidden && pcState.item === item) renderPostcardCanvas();
      }).catch(() => {});
    }
    if (photo && photo.ch && !LOADED_ALBUMS.has(photo.ch)) {
      ensureAlbumLoaded(photo.ch).then(() => {
        if (modal && !modal.hidden && pcState.item === item) {
          const stRefresh = findStickersForPhoto(PHOTO_BY_ID[photo.id] || photo);
          pcState.spot = stRefresh.matched;
          pcState.stickers = stRefresh.list;
          pcState.stickerId = stRefresh.matched ? stRefresh.matched.id : "";
          renderPostcardStickerRow();
          renderPostcardCanvas();
        }
      }).catch(() => {});
    }
  }

  function openPostcardByPhotoId(photoId) {
    const p = PHOTO_BY_ID[photoId];
    if (!p) return;
    openPostcardStudio({
      src: p.web_rel,
      title: `${p.title} · ${p.cn}`,
      meta: `${p.exif_str} · ${p.filter_label}`,
      photoId: p.id
    });
  }

  function closePostcardStudio() {
    const modal = document.getElementById("postcardModal");
    if (modal) modal.hidden = true;
    syncModalClass();
  }

  function exportPostcardPng() {
    const canvas = document.getElementById("pcCanvas");
    const statusEl = document.getElementById("pcStatusMsg");
    if (!canvas) return;
    const ch = (pcState.photo && pcState.photo.ch) || "archive";
    const pid = (pcState.photo && pcState.photo.id) || "plate";
    const filename = `Qzl_${pcState.tpl}_${ch}_${pid}.png`;

    const finishMsg = () => {
      if (statusEl) statusEl.textContent = `已导出高清 PNG (${canvas.width}×${canvas.height})`;
    };

    try {
      if (canvas.toBlob) {
        canvas.toBlob(blob => {
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 4000);
          finishMsg();
        }, "image/png");
      } else {
        const a = document.createElement("a");
        a.href = canvas.toDataURL("image/png");
        a.download = filename;
        a.click();
        finishMsg();
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = "导出受限，可右键画布另存为图片";
    }
  }

  /* ==================== HASH ROUTER ==================== */
  function parseHash() {
    const raw = (location.hash || "#/").replace(/^#\/?/, "");
    if (!raw) return { view: "globe", slug: null };
    const parts = raw.split("/");
    if (parts[0] === "album" && parts[1]) {
      return { view: "album", slug: parts[1] };
    }
    if (parts[0] === "chromatic") {
      return { view: "chromatic", slug: parts[1] || null };
    }
    if (parts[0] === "map") {
      return { view: "globe", slug: null };
    }
    if (parts[0] === "about") {
      return { view: "about", slug: null };
    }
    return { view: "globe", slug: null };
  }

  function applyRoute() {
    const r = parseHash();
    state.route = r;
    const globeView = document.getElementById("view-globe");
    const innerShell = document.getElementById("inner-shell");
    const vAlbum = document.getElementById("view-album");
    const vMap = document.getElementById("view-map");
    const vAbout = document.getElementById("view-about");
    const vChromatic = document.getElementById("view-chromatic");

    stopAboutMiniGlobe();
    closeMobileNav();

    if (r.view === "globe") {
      document.documentElement.setAttribute("data-culture", "europe");
      document.documentElement.removeAttribute("data-album-slug");
      globeView.hidden = false;
      innerShell.hidden = true;
      document.title = "摄影与视觉博物志 · Qzl's Blog";
      initHeroGlobe();
      onXiaoliRouteChange("globe", null);
      return;
    }

    globeView.hidden = true;
    innerShell.hidden = false;
    stopHero2DPlaceholder();
    if (heroGlobe) {
      if (heroGlobe.controls) heroGlobe.controls().autoRotate = false;
      if (typeof heroGlobe.pauseAnimation === "function") heroGlobe.pauseAnimation();
    }
    if (!xiaoliSpriteReady) {
      if ("requestIdleCallback" in window) {
        requestIdleCallback(ensureXiaoliSpriteLoaded, { timeout: 2200 });
      } else {
        setTimeout(ensureXiaoliSpriteLoaded, 1200);
      }
    }

    vAlbum.hidden = r.view !== "album";
    vMap.hidden = r.view !== "map";
    vAbout.hidden = r.view !== "about";
    if (vChromatic) vChromatic.hidden = r.view !== "chromatic";

    if (r.view === "album") {
      const alb = ALBUM_BY_SLUG[r.slug] || DATA.albums[0];
      document.title = `${alb.title} · ${alb.title_cn} — Qzl's Blog`;
      setMobileBarTitle(alb.title_cn || alb.title);
      renderAlbumView(alb.slug);
      onXiaoliRouteChange("album", alb.slug);
      window.scrollTo({ top: 0, behavior: "instant" });
    } else if (r.view === "chromatic") {
      if (r.slug && CHROMATIC_LABEL_BY_ID[r.slug]) {
        state.chromaticTag = r.slug;
      }
      document.title = "色彩光谱漫游 · Chromatic Explorer — Qzl's Blog";
      setMobileBarTitle("色彩光谱漫游");
      renderChromaticView();
      onXiaoliRouteChange("chromatic", null);
      window.scrollTo({ top: 0, behavior: "instant" });
    } else if (r.view === "map") {
      document.title = "World Map · 实景地图 — Qzl's Blog";
      setMobileBarTitle("实景地图");
      renderWorldMapView(r.slug);
      onXiaoliRouteChange("globe", null);
      window.scrollTo({ top: 0, behavior: "instant" });
    } else if (r.view === "about") {
      document.title = "关于与扩展 — Qzl's Blog";
      setMobileBarTitle("关于 About");
      renderAboutView();
      onXiaoliRouteChange("about", null);
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }

  /* ==================== GLOBAL EVENT BINDINGS ==================== */
  function bindEvents() {
    window.addEventListener("hashchange", applyRoute);
    document.addEventListener("visibilitychange", () => {
      if (!heroGlobe) return;
      if (document.hidden || state.route.view !== "globe") {
        if (typeof heroGlobe.pauseAnimation === "function") heroGlobe.pauseAnimation();
      } else if (typeof heroGlobe.resumeAnimation === "function") {
        heroGlobe.resumeAnimation();
      }
    });
    window.addEventListener("resize", () => {
      resizeHeroGlobe();
      if (journalMap) {
        journalMap.invalidateSize();
        const isCoarseOnly = Boolean(
          window.matchMedia && window.matchMedia("(hover: none) and (pointer: coarse)").matches
        );
        if (!isCoarseOnly) {
          if (journalMap.dragging && !journalMap.dragging.enabled()) journalMap.dragging.enable();
          if (journalMap.scrollWheelZoom && !journalMap.scrollWheelZoom.enabled()) journalMap.scrollWheelZoom.enable();
        }
      }
    });

    document.getElementById("globeThemeBtn").addEventListener("click", toggleTheme);
    document.getElementById("sidebarThemeBtn").addEventListener("click", toggleTheme);
    const mobThemeBtn = document.getElementById("mobileThemeBtn");
    if (mobThemeBtn) mobThemeBtn.addEventListener("click", toggleTheme);

    const mobMenuBtn = document.getElementById("mobileMenuBtn");
    const mobCloseBtn = document.getElementById("sidebarCloseBtn");
    const mobBackdrop = document.getElementById("mobileNavBackdrop");
    if (mobMenuBtn) mobMenuBtn.addEventListener("click", openMobileNav);
    if (mobCloseBtn) mobCloseBtn.addEventListener("click", closeMobileNav);
    if (mobBackdrop) mobBackdrop.addEventListener("click", closeMobileNav);

    // Mobile Globe Destination Dock region switcher (smoothly steers the 3D Earth & resets preview!)
    document.querySelectorAll("[data-mgd-region]").forEach(btn => {
      btn.addEventListener("click", () => {
        const reg = btn.getAttribute("data-mgd-region");
        resetMobileGlobePreview();
        renderMobileGlobeDock(reg);
        if (heroGlobe && heroGlobeReady) {
          if (heroGlobe.controls) heroGlobe.controls().autoRotate = false;
          heroGlobe.ringsData([]);
          heroGlobe.pointOfView(
            reg === "Cosmos"
              ? { lat: 31.5, lng: 112.0, altitude: 2.05 }
              : (reg === "China"
                ? { lat: 31.0, lng: 112.0, altitude: 2.38 }
                : { lat: 40.5, lng: 8.0, altitude: 2.25 }),
            850
          );
        }
      });
    });

    const hCard = document.getElementById("globeHoverCard");
    if (hCard) {
      hCard.addEventListener("mouseenter", () => {
        if (hoverLeaveTimer) { clearTimeout(hoverLeaveTimer); hoverLeaveTimer = null; }
      });
      hCard.addEventListener("mouseleave", scheduleGlobeReset);
    }
    const gMount = document.getElementById("globeMount");
    if (gMount) {
      gMount.addEventListener("pointerdown", () => {
        if (hoverLeaveTimer) { clearTimeout(hoverLeaveTimer); hoverLeaveTimer = null; }
        hideHoverCard();
        if (heroGlobe && heroGlobe.controls) heroGlobe.controls().autoRotate = false;
      });
    }

    document.getElementById("goTopBtn").addEventListener("click", e => {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    // Album view-mode & medium filter controls
    document.getElementById("albumToolbar").addEventListener("click", e => {
      const mBtn = e.target.closest("[data-mode]");
      if (mBtn) {
        state.albumMode = mBtn.getAttribute("data-mode");
        renderAlbumView(state.route.slug);
        reactXiaoliToToolbar(state.albumMode === "masonry" ? "瀑布流" : "画册排版");
        return;
      }
      const fBtn = e.target.closest("[data-medium]");
      if (fBtn) {
        state.mediumFilter = fBtn.getAttribute("data-medium");
        renderAlbumView(state.route.slug);
        const lbl = state.mediumFilter === "art" ? "纸上变奏" : (state.mediumFilter === "photo" ? "纯摄影" : "图文全览");
        reactXiaoliToToolbar(lbl);
      }
    });

    // Delegated clicks for Lightbox, Drawer, Chromatic Explorer, Postcard Studio
    document.body.addEventListener("click", e => {
      if (e.target.closest("[data-stop-prop]")) {
        return;
      }

      const pcOpenBtn = e.target.closest("[data-open-postcard]");
      if (pcOpenBtn) {
        e.stopPropagation();
        openPostcardByPhotoId(pcOpenBtn.getAttribute("data-open-postcard"));
        return;
      }

      const chTagBtn = e.target.closest("[data-chroma-tag]");
      if (chTagBtn) {
        state.chromaticTag = chTagBtn.getAttribute("data-chroma-tag");
        state.chromaticLimit = 72;
        renderChromaticView();
        return;
      }

      const crRegBtn = e.target.closest("[data-cr-region]");
      if (crRegBtn) {
        state.chromaticRegion = crRegBtn.getAttribute("data-cr-region");
        state.chromaticLimit = 72;
        renderChromaticView();
        return;
      }

      if (e.target.closest("[data-chroma-more]")) {
        state.chromaticLimit = (state.chromaticLimit || 72) + 120;
        renderChromaticView();
        return;
      }

      const hexBtn = e.target.closest("[data-copy-hex]");
      if (hexBtn) {
        e.stopPropagation();
        const hex = hexBtn.getAttribute("data-copy-hex").toUpperCase();
        const showCopied = () => {
          const toast = document.getElementById("lbSwToast");
          if (toast) {
            toast.textContent = `已复制 ${hex}`;
            toast.classList.add("is-show");
            clearTimeout(toast._t);
            toast._t = setTimeout(() => toast.classList.remove("is-show"), 1600);
          }
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(hex).then(showCopied).catch(showCopied);
        } else {
          showCopied();
        }
        return;
      }

      const lbJumpChroma = e.target.closest("[data-lb-jump-chroma]");
      if (lbJumpChroma) {
        e.stopPropagation();
        const tag = lbJumpChroma.getAttribute("data-lb-jump-chroma");
        closeLightbox();
        state.chromaticTag = tag;
        state.chromaticRegion = "all";
        state.chromaticLimit = 72;
        location.hash = `#chromatic/${tag}`;
        return;
      }

      const drBtn = e.target.closest("[data-open-drawer]");
      if (drBtn) {
        e.stopPropagation();
        openDrawer(drBtn.getAttribute("data-open-drawer"));
        return;
      }

      const photoBtn = e.target.closest("[data-open-photo]");
      if (photoBtn) {
        e.stopPropagation();
        const pid = photoBtn.getAttribute("data-open-photo");
        const p = PHOTO_BY_ID[pid];
        if (p) {
          openLightboxCustom([{
            src: p.web_rel,
            title: `${p.title} · ${p.cn}`,
            meta: `${p.exif_str} · ${p.filter_label}`,
            photoId: p.id
          }], 0);
        }
        return;
      }

      const baseBtn = e.target.closest("[data-basemap]");
      if (baseBtn) {
        applyBasemap(baseBtn.getAttribute("data-basemap"));
        return;
      }

      const gstyleBtn = e.target.closest("[data-gstyle]");
      if (gstyleBtn) {
        applyHeroGlobeStyle(gstyleBtn.getAttribute("data-gstyle"));
        return;
      }

      const spotBtn = e.target.closest("[data-select-spot]");
      if (spotBtn) {
        selectJournalSpot(state.route.slug, spotBtn.getAttribute("data-select-spot"), true);
        return;
      }

      const jstyleBtn = e.target.closest("[data-jstyle]");
      if (jstyleBtn) {
        applyJournalBasemap(jstyleBtn.getAttribute("data-jstyle"));
        return;
      }

      const spTabBtn = e.target.closest("[data-sp-tab]");
      if (spTabBtn) {
        const card = spTabBtn.closest(".specimen-card");
        const tabId = spTabBtn.getAttribute("data-sp-tab");
        if (card) {
          card.querySelectorAll("[data-sp-tab]").forEach(btn => {
            const act = btn === spTabBtn;
            btn.classList.toggle("is-active", act);
            btn.setAttribute("aria-selected", act ? "true" : "false");
          });
          card.querySelectorAll(".sp-item").forEach(item => {
            const grp = item.getAttribute("data-sp-group") || "all";
            item.hidden = tabId !== "all" && grp !== tabId;
          });
        }
        return;
      }

      const jumpBtn = e.target.closest("[data-jump-photo]");
      if (jumpBtn) {
        e.stopPropagation();
        jumpToPhotoWithSpotlight(jumpBtn.getAttribute("data-jump-photo"));
        return;
      }

      const filterSpotBtn = e.target.closest("[data-filter-spot]");
      if (filterSpotBtn) {
        const sid = filterSpotBtn.getAttribute("data-filter-spot");
        const turningOn = state.spotFilterId !== sid;
        state.spotFilterId = turningOn ? sid : null;
        renderAlbumView(state.route.slug);
        if (turningOn) {
          setTimeout(() => {
            const b = document.getElementById("spotFilterBanner") || document.getElementById("albumContent");
            if (b) b.scrollIntoView({ behavior: "smooth", block: "start" });
          }, 60);
        }
        return;
      }

      const clearFilterBtn = e.target.closest("[data-clear-spot-filter]");
      if (clearFilterBtn) {
        state.spotFilterId = null;
        renderAlbumView(state.route.slug);
        return;
      }

      const lbEl = e.target.closest("[data-lb-idx]");
      if (lbEl) {
        const idx = Number(lbEl.getAttribute("data-lb-idx"));
        openLightboxCustom(state.lbItems, idx);
      }
    });

    // Drawer close
    document.getElementById("drawerBackdrop").addEventListener("click", closeDrawer);
    document.getElementById("drawerCloseBtn").addEventListener("click", closeDrawer);

    // Lightbox controls + Mobile Touch Swipe (left/right)
    const lbRoot = document.getElementById("lightbox");
    document.getElementById("lbCloseBtn").addEventListener("click", closeLightbox);
    document.getElementById("lbPrevBtn").addEventListener("click", () => stepLightbox(-1));
    document.getElementById("lbNextBtn").addEventListener("click", () => stepLightbox(1));
    lbRoot.addEventListener("click", e => {
      if (e.target.id === "lightbox" || e.target.classList.contains("lb-stage")) {
        closeLightbox();
      }
    });
    let lbTouchX = 0, lbTouchY = 0;
    lbRoot.addEventListener("touchstart", e => {
      if (e.touches && e.touches.length === 1) {
        lbTouchX = e.touches[0].clientX;
        lbTouchY = e.touches[0].clientY;
      }
    }, { passive: true });
    lbRoot.addEventListener("touchend", e => {
      if (!e.changedTouches || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - lbTouchX;
      const dy = e.changedTouches[0].clientY - lbTouchY;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        stepLightbox(dx < 0 ? 1 : -1);
      }
    }, { passive: true });

    // Postcard & EXIF Gallery Frame Studio controls
    const pcCloseBtn = document.getElementById("pcCloseBtn");
    const pcBackdrop = document.getElementById("pcBackdrop");
    if (pcCloseBtn) pcCloseBtn.addEventListener("click", closePostcardStudio);
    if (pcBackdrop) pcBackdrop.addEventListener("click", closePostcardStudio);

    const pcTplBtns = document.getElementById("pcTemplateBtns");
    if (pcTplBtns) {
      pcTplBtns.addEventListener("click", e => {
        const btn = e.target.closest("[data-pc-tpl]");
        if (!btn) return;
        pcState.tpl = btn.getAttribute("data-pc-tpl");
        pcTplBtns.querySelectorAll("[data-pc-tpl]").forEach(b => b.classList.toggle("active", b === btn));
        renderPostcardStickerRow();
        renderPostcardCanvas();
      });
    }

    const pcPaperBtns = document.getElementById("pcPaperBtns");
    if (pcPaperBtns) {
      pcPaperBtns.addEventListener("click", e => {
        const btn = e.target.closest("[data-pc-paper]");
        if (!btn) return;
        pcState.paper = btn.getAttribute("data-pc-paper");
        pcPaperBtns.querySelectorAll("[data-pc-paper]").forEach(b => b.classList.toggle("active", b === btn));
        renderPostcardCanvas();
      });
    }

    const pcStickerRow = document.getElementById("pcStickerRow");
    if (pcStickerRow) {
      pcStickerRow.addEventListener("click", e => {
        const btn = e.target.closest("[data-pc-sticker]");
        if (!btn) return;
        pcState.stickerId = btn.getAttribute("data-pc-sticker");
        if (pcState.stickerId) {
          const hit = pcState.stickers.find(s => s.id === pcState.stickerId);
          if (hit) pcState.spot = hit;
        }
        pcStickerRow.querySelectorAll("[data-pc-sticker]").forEach(b => b.classList.toggle("is-active", b === btn));
        renderPostcardCanvas();
      });
    }

    const pcMsgInput = document.getElementById("pcMsgInput");
    if (pcMsgInput) {
      pcMsgInput.addEventListener("input", () => {
        pcState.msg = pcMsgInput.value;
        renderPostcardCanvas();
      });
    }

    const pcResetPoemBtn = document.getElementById("pcResetPoemBtn");
    if (pcResetPoemBtn) {
      pcResetPoemBtn.addEventListener("click", () => {
        pcState.msg = pcState.defaultMsg;
        if (pcMsgInput) pcMsgInput.value = pcState.msg;
        renderPostcardCanvas();
      });
    }

    const pcClearMsgBtn = document.getElementById("pcClearMsgBtn");
    if (pcClearMsgBtn) {
      pcClearMsgBtn.addEventListener("click", () => {
        pcState.msg = "";
        if (pcMsgInput) pcMsgInput.value = "";
        renderPostcardCanvas();
      });
    }

    const bindPcCheck = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("change", () => {
        pcState[key] = !!el.checked;
        renderPostcardCanvas();
      });
    };
    bindPcCheck("pcShowPostmark", "postmark");
    bindPcCheck("pcShowPalette", "palette");
    bindPcCheck("pcShowExif", "exif");

    const pcDownloadBtn = document.getElementById("pcDownloadBtn");
    if (pcDownloadBtn) pcDownloadBtn.addEventListener("click", exportPostcardPng);

    // Keyboard shortcuts (Postcard Studio -> Lightbox -> Drawer -> Mobile Nav)
    window.addEventListener("keydown", e => {
      const pcModal = document.getElementById("postcardModal");
      if (pcModal && !pcModal.hidden) {
        if (e.key === "Escape") closePostcardStudio();
        return;
      }
      const lbOpen = !document.getElementById("lightbox").hidden;
      if (lbOpen) {
        if (e.key === "Escape") closeLightbox();
        else if (e.key === "ArrowLeft") stepLightbox(-1);
        else if (e.key === "ArrowRight") stepLightbox(1);
        return;
      }
      if (e.key === "Escape") {
        if (!document.getElementById("fieldDrawer").hidden) closeDrawer();
        else if (document.body.classList.contains("mobile-nav-open")) closeMobileNav();
      }
    });
  }

  /* ==================== BOOT ==================== */
  setTheme(readBlogSavedTheme(), false);
  initXiaoliCompanion();
  bindEvents();

  function bootApp() {
    ensureManifestLoaded()
      .then(() => {
        renderLandingList();
        applyRoute();
      })
      .catch(() => {
        showGlobeMountStatus("目录清单加载失败，请检查网络后重试", false);
        const mount = document.getElementById("globeMount");
        if (mount) {
          const pill = mount.querySelector(".async-status-pill");
          if (pill) {
            pill.innerHTML = '<span>目录清单加载失败</span><button type="button" class="async-retry-btn" id="retryBootBtn">重新加载</button>';
            const rb = document.getElementById("retryBootBtn");
            if (rb) rb.addEventListener("click", () => { manifestPromise = null; bootApp(); });
          }
        }
      });
  }
  bootApp();
})();
