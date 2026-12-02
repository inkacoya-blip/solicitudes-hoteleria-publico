/**
 * Temas de temporada del tótem: fecha, frase, adorno junto al logo y efecto de fondo.
 * Para agregar una fiesta: una entrada en TEMAS (desde/hasta como MM-DD; si «hasta» es menor que «desde» cruza el fin de año;
 * `pascua: [a, b]` = días antes/después del Domingo de Pascua), un adorno en ORN y un efecto en FX.
 * Para ver un tema fuera de fecha (pruebas): totem.html?tema=carnaval
 */
(function () {
  'use strict';

  var ORO = ['#FFD54F', '#FFC107', '#FFE082', '#F2A23A'];
  var SERPENTINAS = ['#FF4081', '#FFD54F', '#40C4FF', '#69F0AE', '#B388FF', '#FF6E40'];
  var CINTAS = ['#E53935', '#FDD835', '#1E88E5', '#43A047', '#EC407A', '#FB8C00'];

  var TEMAS = [
    { id: 'ano-nuevo', nombre: 'Año Nuevo', desde: '12-27', hasta: '01-07', saludo: function (hoy) { return '¡Bienvenido ' + (hoy.md >= '12-01' ? hoy.year + 1 : hoy.year) + '!'; }, fx: 'confeti-oro', orn: 'gorro-fiesta' },
    { id: 'carnaval', nombre: 'Carnavales', pascua: [-51, -47], saludo: '¡Feliz Carnaval!', fx: 'serpentinas', orn: 'antifaz' },
    { id: 'semana-santa', nombre: 'Semana Santa', pascua: [-7, 0], saludo: 'Que esta Semana Santa nos traiga paz', fx: 'olivo', orn: 'cruz' },
    { id: 'trabajador', nombre: 'Día del Trabajador', desde: '04-29', hasta: '05-01', saludo: '¡Feliz Día del Trabajador!', fx: 'engranajes', orn: 'casco' },
    { id: 'glorias-navales', nombre: 'Glorias Navales', desde: '05-19', hasta: '05-21', saludo: '¡Honor y gloria a nuestros héroes!', fx: 'olas', orn: 'gorra-marinero' },
    { id: 'pueblos-indigenas', nombre: 'Pueblos Indígenas', desde: '06-19', hasta: '06-22', saludo: 'Honramos a los pueblos originarios', fx: 'sol', orn: 'chacana' },
    { id: 'tirana', nombre: 'La Tirana', desde: '07-12', hasta: '07-18', saludo: '¡Viva la Virgen del Carmen!', fx: 'cintas', orn: 'roseta' },
    { id: 'ayquina', nombre: 'Virgen de Guadalupe de Ayquina', desde: '09-06', hasta: '09-08', saludo: '¡Viva la Virgen de Guadalupe de Ayquina!', fx: 'velitas', orn: 'corona-virgen' },
    { id: 'patrias', nombre: 'Fiestas Patrias', desde: '09-16', hasta: '09-20', saludo: '¡Viva Chile! ¡Felices Fiestas Patrias!', fx: 'banderitas', orn: 'chupalla' },
    { id: 'halloween', nombre: 'Halloween', desde: '10-28', hasta: '10-31', saludo: '¡Feliz Halloween!', fx: 'murcielagos', orn: 'bruja' },
    { id: 'navidad', nombre: 'Navidad', desde: '12-01', hasta: '12-26', saludo: '¡Feliz Navidad!', fx: 'nieve', orn: 'gorro-navidad' }
  ];

  // ---------- Fechas ----------

  /** Domingo de Pascua (algoritmo de Meeus/Jones/Butcher), en UTC. */
  function pascua(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    var g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    var mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
    return Date.UTC(y, mes - 1, dia);
  }
  function mmdd(ms) {
    var d = new Date(ms), m = d.getUTCMonth() + 1, day = d.getUTCDate();
    return (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }
  function ventana(t, year) {
    if (t.pascua) { var p = pascua(year); return [mmdd(p + t.pascua[0] * 864e5), mmdd(p + t.pascua[1] * 864e5)]; }
    return [t.desde, t.hasta];
  }
  function chileHoy() {
    var parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    var m = {};
    parts.forEach(function (part) { m[part.type] = part.value; });
    return { year: parseInt(m.year, 10), md: m.month + '-' + m.day };
  }
  function forzado() {
    var m = /[?&]tema=([a-z-]+)/.exec(window.location.search);
    if (!m) return null;
    for (var i = 0; i < TEMAS.length; i++) if (TEMAS[i].id === m[1]) return TEMAS[i];
    return null;
  }
  /** Tema que corresponde hoy (hora de Chile), o null fuera de fiestas. */
  function actual() {
    var f = forzado();
    if (f) return f;
    var hoy = chileHoy();
    for (var i = 0; i < TEMAS.length; i++) {
      var w = ventana(TEMAS[i], hoy.year);
      var dentro = w[0] <= w[1] ? (hoy.md >= w[0] && hoy.md <= w[1]) : (hoy.md >= w[0] || hoy.md <= w[1]);
      if (dentro) return TEMAS[i];
    }
    return null;
  }

  // ---------- Adornos junto al logo (SVG) ----------

  function estrella(cx, cy, R, r, puntas) {
    var pts = [];
    for (var i = 0; i < puntas * 2; i++) {
      var ang = -Math.PI / 2 + (i * Math.PI) / puntas, rad = i % 2 === 0 ? R : r;
      pts.push((cx + rad * Math.cos(ang)).toFixed(1) + ',' + (cy + rad * Math.sin(ang)).toFixed(1));
    }
    return pts.join(' ');
  }

  // Todos los adornos del logo se dibujan en el mismo cuadro que el gorro de Santa (230 x 165),
  // para que queden exactamente en la misma posicion sobre el logo.
  function sv(inner, defs) { return '<svg viewBox="0 0 230 165">' + (defs ? '<defs>' + defs + '</defs>' : '') + inner + '</svg>'; }

  var ORN = {
    'gorro-navidad': function () { return ''; }, // el gorro de Navidad ya va en la pagina (.gorro)
    'gorro-fiesta': function () {
      return sv('<path d="M152 6 L228 126 L76 126 Z" fill="url(#pf1)"/><g clip-path="url(#pf2)" stroke="#FFD54F" stroke-width="9"><path d="M50 114 L250 56"/><path d="M50 86 L250 28"/><path d="M50 58 L210 12"/></g>' +
        '<circle cx="132" cy="96" r="3.5" fill="#FFE082"/><circle cx="172" cy="78" r="3.5" fill="#FFE082"/><circle cx="150" cy="58" r="3" fill="#FFE082"/>' +
        '<ellipse cx="152" cy="126" rx="80" ry="12" fill="#FFD54F"/><ellipse cx="152" cy="123" rx="80" ry="10" fill="#FFE082"/>' +
        '<circle cx="152" cy="12" r="15" fill="#FFE082"/><circle cx="147" cy="8" r="4.5" fill="#fff" fill-opacity=".75"/>',
        '<linearGradient id="pf1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#A66BE8"/><stop offset="1" stop-color="#5B2FA8"/></linearGradient><clipPath id="pf2"><path d="M152 6 L228 126 L76 126 Z"/></clipPath>');
    },
    antifaz: function () {
      return sv('<g transform="translate(60 40) scale(1.36)">' +
        '<ellipse cx="104" cy="14" rx="7" ry="22" transform="rotate(35 104 14)" fill="#FF4081"/><ellipse cx="116" cy="26" rx="6" ry="20" transform="rotate(62 116 26)" fill="#40C4FF"/><ellipse cx="94" cy="8" rx="5" ry="17" transform="rotate(12 94 8)" fill="#FFD54F"/>' +
        '<ellipse cx="22" cy="14" rx="7" ry="22" transform="rotate(-35 22 14)" fill="#69F0AE"/><ellipse cx="34" cy="6" rx="5" ry="17" transform="rotate(-12 34 6)" fill="#FF6E40"/>' +
        '<path fill-rule="evenodd" fill="url(#af1)" stroke="#FFD54F" stroke-width="3" d="M6 38 C22 16 46 18 62 30 C78 18 102 16 118 38 C112 64 84 72 66 50 L58 50 C40 72 12 64 6 38 Z M26 40 a15 9 0 1 0 30 0 a15 9 0 1 0 -30 0 Z M68 40 a15 9 0 1 0 30 0 a15 9 0 1 0 -30 0 Z"/>' +
        '<circle cx="14" cy="38" r="2.4" fill="#FFD54F"/><circle cx="110" cy="38" r="2.4" fill="#FFD54F"/><circle cx="62" cy="26" r="2.4" fill="#FFD54F"/></g>',
        '<linearGradient id="af1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#B07CF0"/><stop offset="1" stop-color="#6A2FB8"/></linearGradient>');
    },
    // Semana Santa: cruz morada con luz y ramas de olivo al pie.
    cruz: function () {
      var hojas = '', s, i;
      for (s = -1; s <= 1; s += 2) {
        for (i = 0; i < 5; i++) {
          var x = 152 + s * (12 + i * 13), y = 136 - i * 3.5, up = i % 2 ? -1 : 1;
          hojas += '<ellipse cx="' + x + '" cy="' + (y + up * 4) + '" rx="12" ry="4.4" transform="rotate(' + (s * (-28 + up * 18)) + ' ' + x + ' ' + (y + up * 4) + ')" fill="' + (i % 2 ? '#8FB45A' : '#6E9540') + '"/>';
        }
      }
      return sv('<circle cx="152" cy="74" r="66" fill="url(#cg1)"/>' +
        '<path d="M140 8 H164 V36 H198 V60 H164 V136 H140 V60 H106 V36 H140 Z" fill="url(#cz1)" stroke="#FFD54F" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<path d="M146 14 V130" stroke="#fff" stroke-opacity=".28" stroke-width="4" stroke-linecap="round"/><path d="M112 42 H192" stroke="#fff" stroke-opacity=".22" stroke-width="3.4" stroke-linecap="round"/>' +
        '<path d="M96 138 C 124 128 180 128 208 138" fill="none" stroke="#5D7B2E" stroke-width="3.4" stroke-linecap="round"/>' + hojas,
        '<radialGradient id="cg1"><stop offset="0" stop-color="#FFF3B0" stop-opacity=".95"/><stop offset=".55" stop-color="#FFE082" stop-opacity=".4"/><stop offset="1" stop-color="#FFE082" stop-opacity="0"/></radialGradient>' +
        '<linearGradient id="cz1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9A6FE0"/><stop offset="1" stop-color="#4527A0"/></linearGradient>');
    },
    casco: function () {
      return sv('<path d="M80 126 C 80 52 118 22 152 22 C 190 22 226 54 226 126 Z" fill="url(#cs1)"/>' +
        '<path d="M138 24 C 144 12 162 12 168 24 L168 120 L138 120 Z" fill="#F0A800"/><path d="M143 26 C 147 18 159 18 163 26 L163 112 L143 112 Z" fill="#FFD54F"/>' +
        '<path d="M96 88 C 100 56 122 38 142 32 C 118 46 108 66 106 100 Z" fill="#fff" fill-opacity=".38"/>' +
        '<path d="M62 126 L242 126 C 248 126 248 140 238 140 L 68 140 C 58 140 56 126 62 126 Z" fill="#E59800"/><path d="M62 126 L242 126" stroke="#FFE082" stroke-width="3" stroke-linecap="round"/>',
        '<linearGradient id="cs1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFE06A"/><stop offset="1" stop-color="#F5A800"/></linearGradient>');
    },
    'gorra-marinero': function () {
      return sv('<path d="M200 118 C 218 128 226 144 224 160 C 216 148 206 142 196 138 Z" fill="#14306B"/><path d="M212 120 C 232 130 240 146 238 162 C 230 150 220 144 210 140 Z" fill="#14306B"/>' +
        '<path d="M86 108 C 76 62 110 28 152 28 C 194 28 228 62 218 108 Z" fill="#fff"/><path d="M96 90 C 98 60 120 40 146 34 C 124 48 112 68 110 100 Z" fill="#DDE6F2"/>' +
        '<path d="M82 104 L222 104 L224 130 C 192 142 112 142 80 130 Z" fill="#14306B"/><path d="M82 116 C 112 128 192 128 222 116" fill="none" stroke="#FFD54F" stroke-width="3.2"/>' +
        '<g fill="none" stroke="#FFD54F" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" transform="translate(152 80) scale(.34) translate(-50 -56)"><circle cx="50" cy="15" r="8"/><path d="M50 24 L50 96"/><path d="M32 40 L68 40"/><path d="M12 66 C16 94 50 106 50 96 C50 106 84 94 88 66"/></g>' +
        '<circle cx="152" cy="26" r="9" fill="#D32F2F"/><circle cx="149" cy="23" r="3" fill="#fff" fill-opacity=".6"/>');
    },
    // Pueblos Indigenas: chacana (cruz andina escalonada) dorada.
    chacana: function () {
      var forma = 'M35 0 L65 0 L65 15 L85 15 L85 35 L100 35 L100 65 L85 65 L85 85 L65 85 L65 100 L35 100 L35 85 L15 85 L15 65 L0 65 L0 35 L15 35 L15 15 L35 15 Z';
      return sv('<circle cx="155" cy="76" r="70" fill="url(#ch2)"/>' +
        '<g transform="translate(74 2) scale(1.58)"><path fill-rule="evenodd" fill="url(#ch1)" stroke="#8A5A00" stroke-width="2.2" stroke-linejoin="round" d="' + forma + ' M62 50 a12 12 0 1 0 -24 0 a12 12 0 1 0 24 0 Z"/>' +
        '<path d="M35 0" fill="none"/><path transform="translate(19 19) scale(.62)" fill="none" stroke="#8A5A00" stroke-width="3" stroke-linejoin="round" d="M35 0 L65 0 L65 15 L85 15 L85 35 L100 35 L100 65 L85 65 L85 85 L65 85 L65 100 L35 100 L35 85 L15 85 L15 65 L0 65 L0 35 L15 35 L15 15 L35 15 Z"/><circle cx="50" cy="50" r="5" fill="#8A5A00"/></g>',
        '<linearGradient id="ch1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFE9A0"/><stop offset=".5" stop-color="#FFC93C"/><stop offset="1" stop-color="#D98E00"/></linearGradient>' +
        '<radialGradient id="ch2"><stop offset="0" stop-color="#FFE082" stop-opacity=".7"/><stop offset="1" stop-color="#FFE082" stop-opacity="0"/></radialGradient>');
    },
    // La Tirana: roseta de cintas de colores con las cintas colgando.
    roseta: function () {
      var cint = '', cc = ['#E53935', '#FDD835', '#1E88E5', '#43A047', '#EC407A'], an = [-30, -15, 0, 15, 30], i;
      for (i = 0; i < 5; i++) { cint += '<g transform="rotate(' + an[i] + ' 138 92)"><path d="M130 92 h16 v68 l-8 -11 l-8 11 z" fill="' + cc[i] + '" stroke="#00000030" stroke-width="1"/></g>'; }
      var pl = '', a;
      for (i = 0; i < 24; i++) { a = (i * Math.PI * 2) / 24; pl += '<line x1="' + (140 + 12 * Math.cos(a)).toFixed(1) + '" y1="' + (66 + 12 * Math.sin(a)).toFixed(1) + '" x2="' + (140 + 48 * Math.cos(a)).toFixed(1) + '" y2="' + (66 + 48 * Math.sin(a)).toFixed(1) + '"/>'; }
      return sv(cint + '<circle cx="140" cy="66" r="50" fill="#E53935"/><circle cx="140" cy="66" r="41" fill="#FDD835"/><circle cx="140" cy="66" r="32" fill="#1E88E5"/><circle cx="140" cy="66" r="23" fill="#43A047"/><circle cx="140" cy="66" r="14" fill="#EC407A"/>' +
        '<g stroke="#000" stroke-opacity=".18" stroke-width="1.6">' + pl + '</g><circle cx="140" cy="66" r="7" fill="#fff"/>' +
        '<polygon points="' + estrella(196, 22, 9, 3.6, 4) + '" fill="#fff"/><polygon points="' + estrella(92, 34, 7, 2.8, 4) + '" fill="#FFE082"/><polygon points="' + estrella(200, 96, 6, 2.4, 4) + '" fill="#FFE082"/>');
    },
    // Virgen de Guadalupe de Ayquina: corona de la Virgen con cruz.
    'corona-virgen': function () {
      return sv('<circle cx="152" cy="86" r="76" fill="url(#vg2)"/>' +
        '<rect x="148" y="10" width="9" height="40" rx="2" fill="url(#vg1)"/><rect x="136" y="20" width="33" height="9" rx="2" fill="url(#vg1)"/>' +
        '<path d="M84 124 L92 66 L122 96 L152 52 L182 96 L212 66 L220 124 Z" fill="url(#vg1)" stroke="#9A6A00" stroke-width="2.4" stroke-linejoin="round"/>' +
        '<path d="M80 122 L224 122 L226 140 C 190 148 114 148 78 140 Z" fill="url(#vg1)" stroke="#9A6A00" stroke-width="2.4" stroke-linejoin="round"/>' +
        '<circle cx="92" cy="66" r="6" fill="#E53935"/><circle cx="212" cy="66" r="6" fill="#E53935"/><circle cx="152" cy="52" r="7" fill="#1E88E5"/>' +
        '<circle cx="122" cy="98" r="5" fill="#fff"/><circle cx="182" cy="98" r="5" fill="#fff"/>' +
        '<g fill="#E53935"><circle cx="106" cy="132" r="4.4"/><circle cx="152" cy="136" r="4.4"/><circle cx="198" cy="132" r="4.4"/></g><g fill="#fff"><circle cx="129" cy="135" r="3.2"/><circle cx="175" cy="135" r="3.2"/></g>',
        '<linearGradient id="vg1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFEFA8"/><stop offset=".5" stop-color="#FFC93C"/><stop offset="1" stop-color="#D98E00"/></linearGradient>' +
        '<radialGradient id="vg2"><stop offset="0" stop-color="#FFF3B0" stop-opacity=".75"/><stop offset="1" stop-color="#FFF3B0" stop-opacity="0"/></radialGradient>');
    },
    chupalla: function () {
      var trenza = '', i;
      for (i = 0; i < 7; i++) { var x = 120 + i * 11.5; trenza += '<path d="M' + x + ' 62 L' + (x - 2) + ' 100" stroke="#C9A24B" stroke-width="1.6"/>'; }
      return sv('<ellipse cx="152" cy="118" rx="94" ry="19" fill="#D9AE5C"/><ellipse cx="152" cy="118" rx="80" ry="13" fill="none" stroke="#BF9440" stroke-width="2" stroke-dasharray="5 4"/>' +
        '<path d="M106 116 C 104 70 128 50 152 50 C 176 50 200 70 198 116 C 180 126 124 126 106 116 Z" fill="#E8C77A"/>' + trenza +
        '<path d="M110 74 C 114 62 130 54 146 52 C 128 60 118 72 116 90 Z" fill="#fff" fill-opacity=".35"/>' +
        '<path d="M105 104 C 124 112 180 112 199 104 L199 116 C 180 126 124 126 105 116 Z" fill="#0039A6"/><path d="M105 110 C 124 118 180 118 199 110 L199 114 C 180 122 124 122 105 114 Z" fill="#fff"/><path d="M105 113 C 124 121 180 121 199 113 L199 116 C 180 124 124 124 105 116 Z" fill="#D52B1E"/>' +
        '<g transform="translate(96 120)"><polygon points="-6,6 4,6 0,30 -8,24" fill="#0039A6"/><polygon points="2,6 12,6 14,26 8,24 4,30" fill="#D52B1E"/><circle cx="3" cy="0" r="13" fill="#D52B1E"/><circle cx="3" cy="0" r="9" fill="#fff"/><circle cx="3" cy="0" r="5" fill="#0039A6"/></g>');
    },
    bruja: function () {
      return sv('<ellipse cx="152" cy="128" rx="88" ry="13" fill="#1F1238"/>' +
        '<path d="M92 126 L212 126 C 196 98 186 76 178 58 C 168 36 138 24 104 10 C 128 30 132 54 122 78 C 114 98 102 112 92 126 Z" fill="url(#bj1)"/>' +
        '<path d="M110 104 C 140 113 182 113 206 104 L212 126 C 180 137 122 137 92 126 Z" fill="#FF8F00"/>' +
        '<rect x="142" y="106" width="26" height="22" rx="3" fill="#FFD54F"/><rect x="148" y="112" width="14" height="10" rx="2" fill="#FF8F00"/>' +
        '<path d="M112 80 C 120 62 126 46 120 30" fill="none" stroke="#fff" stroke-opacity=".18" stroke-width="5" stroke-linecap="round"/>',
        '<linearGradient id="bj1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4A2C7A"/><stop offset="1" stop-color="#1C1033"/></linearGradient>');
    }
  };

  // ---------- Efectos de fondo ----------

  function rnd(a, b) { return a + Math.random() * (b - a); }
  function nodo(cls, estilo) {
    var n = document.createElement('span');
    n.className = cls;
    if (estilo) for (var k in estilo) if (Object.prototype.hasOwnProperty.call(estilo, k)) n.style[k] = estilo[k];
    return n;
  }
  function veces(n, fn) { for (var i = 0; i < n; i++) fn(i); }

  var BANDERA = '<svg viewBox="0 0 60 42"><rect width="60" height="21" fill="#fff"/><rect y="21" width="60" height="21" fill="#D52B1E"/><rect width="21" height="21" fill="#0039A6"/><polygon points="' + estrella(10.5, 10.5, 7, 2.9, 5) + '" fill="#fff"/></svg>';
  var MURCIELAGO = '<svg viewBox="0 0 70 34"><path class="ala" d="M35 22 C28 8 14 4 2 8 C8 12 8 20 12 26 C18 20 22 22 26 28 C30 24 32 24 35 30 C38 24 40 24 44 28 C48 22 52 20 58 26 C62 20 62 12 68 8 C56 4 42 8 35 22 Z" fill="#0E0820"/><ellipse cx="35" cy="22" rx="5.4" ry="8.4" fill="#0E0820"/><polygon points="30.5,15 32.5,6 35,14" fill="#0E0820"/><polygon points="39.5,15 37.5,6 35,14" fill="#0E0820"/><circle cx="33" cy="19.4" r="1.7" fill="#FF3B3B"/><circle cx="37" cy="19.4" r="1.7" fill="#FF3B3B"/><polygon points="33.2,25 34.2,25 33.7,27.6" fill="#fff"/><polygon points="35.8,25 36.8,25 36.3,27.6" fill="#fff"/></svg>';
  var PALOMA = '<svg viewBox="0 0 90 50"><path class="ala" d="M46 26 C 44 8 56 0 74 2 C 66 8 62 16 58 28 Z" fill="#EEF3FA"/><path d="M30 26 C 36 34 54 38 66 29 L78 20 C 70 20 62 21 56 22 C 48 14 38 16 30 26 Z" fill="#fff"/><circle cx="72" cy="20" r="6" fill="#fff"/><path d="M77 19 L86 21.5 L77 23 Z" fill="#F3B63F"/><circle cx="73.4" cy="18.6" r="1.2" fill="#223"/><path d="M30 28 L10 44 L28 38 Z" fill="#E3EAF4"/><path class="ala" d="M42 26 C 36 10 22 4 6 8 C 16 14 24 22 32 32 Z" fill="#fff"/></svg>';
  var GAVIOTA = '<svg viewBox="0 0 60 30"><path class="ala" d="M2 20 C 12 3 24 4 30 16 C 36 4 48 3 58 20 C 48 14 38 15 30 25 C 22 15 12 14 2 20 Z" fill="#fff"/></svg>';
  var ARANA = '<svg viewBox="0 0 44 34"><g stroke="#0C0814" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M17 17 L5 6 L1 14"/><path d="M16 20 L3 18 L1 27"/><path d="M17 24 L5 31 L2 26"/><path d="M18 14 L11 3 L6 5"/><path d="M27 17 L39 6 L43 14"/><path d="M28 20 L41 18 L43 27"/><path d="M27 24 L39 31 L42 26"/><path d="M26 14 L33 3 L38 5"/></g><ellipse cx="22" cy="22" rx="8.5" ry="9" fill="#0C0814"/><circle cx="22" cy="12" r="5.4" fill="#0C0814"/><circle cx="19.8" cy="11" r="1.6" fill="#FF3B3B"/><circle cx="24.2" cy="11" r="1.6" fill="#FF3B3B"/><path d="M22 18 L19.5 22 L22 26 L24.5 22 Z" fill="#E53935"/></svg>';

  /** Wiphala (bandera andina): 7x7 cuadros en diagonales de color; la diagonal blanca va al centro. */
  var WIPHALA = (function () {
    var col = { 0: '#FFFFFF', 1: '#FFD500', 2: '#FFD500', 3: '#F7821B', 4: '#F7821B', 5: '#E22B2B', 6: '#E22B2B', '-1': '#2E9E3C', '-2': '#2E9E3C', '-3': '#1E6FD6', '-4': '#1E6FD6', '-5': '#7B3FA0', '-6': '#7B3FA0' };
    var r, c, out = '<svg viewBox="0 0 70 70">';
    for (r = 0; r < 7; r++) for (c = 0; c < 7; c++) out += '<rect x="' + c * 10 + '" y="' + r * 10 + '" width="10.2" height="10.2" fill="' + col[c - r] + '"/>';
    return out + '</svg>';
  })();

  var VELERO = (function () {
    var s = '<svg viewBox="0 0 220 160"><g stroke="#C9D2DC" stroke-width="1.4"><path d="M18 118 L204 118 L184 144 L44 144 Z" fill="#14233F" stroke="none"/><path d="M26 118 L198 118" stroke="#fff" stroke-width="3"/><path d="M204 118 L222 106" stroke="#5A4630" stroke-width="3"/></g>', m, i;
    var mx = [62, 110, 158];
    for (i = 0; i < 3; i++) {
      m = mx[i];
      s += '<line x1="' + m + '" y1="14" x2="' + m + '" y2="118" stroke="#5A4630" stroke-width="3"/>' +
        '<path d="M' + (m - 27) + ' 28 L' + (m + 27) + ' 28 L' + (m + 31) + ' 62 L' + (m - 31) + ' 62 Z" fill="#FAFAFA" stroke="#B8C4CF" stroke-width="1.6"/>' +
        '<path d="M' + (m - 31) + ' 66 L' + (m + 31) + ' 66 L' + (m + 35) + ' 104 L' + (m - 35) + ' 104 Z" fill="#F2F5F8" stroke="#B8C4CF" stroke-width="1.6"/>' +
        '<g class="banderin"><rect x="' + m + '" y="8" width="20" height="7" fill="#fff"/><rect x="' + m + '" y="15" width="20" height="7" fill="#D52B1E"/><rect x="' + m + '" y="8" width="8" height="7" fill="#0039A6"/></g>';
    }
    return s + '<path d="M0 148 C 20 140 40 156 60 148 S 100 140 120 148 S 160 156 180 148 S 208 140 220 148" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="3"/></svg>';
  })();

  function engranaje(n, R, r) {
    var p = [], i, a, t = 0.16;
    for (i = 0; i < n; i++) {
      a = (i * 2 * Math.PI) / n;
      [[R, a - t], [R, a + t], [r, a + Math.PI / n - t * 1.5], [r, a + Math.PI / n + t * 1.5]].forEach(function (q) { p.push((q[0] * Math.cos(q[1])).toFixed(1) + ',' + (q[0] * Math.sin(q[1])).toFixed(1)); });
    }
    return '<svg viewBox="-100 -100 200 200"><path fill-rule="evenodd" fill="#FFD54F" d="M' + p.join(' L') + ' Z M30 0 a30 30 0 1 0 -60 0 a30 30 0 1 0 60 0 Z"/></svg>';
  }

  function volantin(c) {
    return '<svg viewBox="0 0 50 110"><polygon points="25,2 48,34 25,70 2,34" fill="' + c[0] + '"/>' +
      '<polygon points="25,2 48,34 25,34" fill="' + c[1] + '"/><polygon points="25,70 2,34 25,34" fill="' + c[1] + '"/>' +
      '<g stroke="#fff" stroke-width="1.6" stroke-opacity=".85"><line x1="25" y1="2" x2="25" y2="70"/><line x1="2" y1="34" x2="48" y2="34"/></g>' +
      '<polygon points="25,2 48,34 25,70 2,34" fill="none" stroke="' + c[2] + '" stroke-width="2.4"/>' +
      '<path d="M25 70 C 15 80 35 88 25 98 C 17 106 30 108 25 110" fill="none" stroke="#fff" stroke-width="1.8"/>' +
      '<polygon points="25,80 18,76 18,84" fill="' + c[1] + '"/><polygon points="25,80 32,76 32,84" fill="' + c[1] + '"/>' +
      '<polygon points="25,95 19,91 19,99" fill="' + c[2] + '"/><polygon points="25,95 31,91 31,99" fill="' + c[2] + '"/></svg>';
  }

  /** Glifos dorados que caen (estrellitas, destellos). */
  function cae(fx, n, glifo, tmin, tmax, dmin, dmax) {
    veces(n, function () {
      var g = nodo('p dorada', { left: rnd(0, 98) + '%', fontSize: rnd(tmin, tmax) + 'px', animationDuration: rnd(dmin, dmax) + 's', animationDelay: -rnd(0, dmax) + 's' });
      g.textContent = glifo;
      fx.appendChild(g);
    });
  }
  /** Piezas de color que caen girando (papel picado, confeti). */
  function papelitos(fx, n, colores, tmin, tmax) {
    veces(n, function (i) {
      var s = rnd(tmin, tmax);
      fx.appendChild(nodo('p confeti', { left: rnd(0, 98) + '%', width: s + 'px', height: (s * rnd(0.8, 1.5)) + 'px', background: colores[i % colores.length], animationDuration: rnd(6, 13) + 's', animationDelay: -rnd(0, 13) + 's' }));
    });
  }
  function petalos(fx, n, clase) {
    veces(n, function () {
      fx.appendChild(nodo('p petalo' + (clase ? ' ' + clase : ''), { left: rnd(0, 98) + '%', width: rnd(9, 15) + 'px', height: rnd(13, 21) + 'px', animationDuration: rnd(9, 16) + 's', animationDelay: -rnd(0, 16) + 's' }));
    });
  }
  /** Fuegos artificiales: cada uno es un estallido de 14 chispas. */
  function fuegos(fx, n, colores) {
    veces(n, function (i) {
      var f = nodo('fx-fuego', { left: rnd(10, 88) + '%', top: rnd(7, 46) + '%' });
      var col = colores[i % colores.length], dur = rnd(4.5, 7), del = -rnd(0, 7), r = rnd(95, 165), j;
      for (j = 0; j < 16; j++) {
        var p = document.createElement('i');
        p.style.setProperty('--a', (j * 360 / 16) + 'deg');
        p.style.setProperty('--r', r + 'px');
        p.style.setProperty('--c', col);
        p.style.animationDuration = dur + 's';
        p.style.animationDelay = del + 's';
        f.appendChild(p);
      }
      fx.appendChild(f);
    });
  }
  /** Telarana en una esquina (con mas anillos y radios). */
  var TELA = (function () {
    var d = 'M0 0 L100 0 M0 0 L95 28 M0 0 L82 58 M0 0 L58 82 M0 0 L28 95 M0 0 L0 100', r, rs = [20, 38, 58, 80];
    for (r = 0; r < rs.length; r++) {
      var k = rs[r], q = k * 0.78;
      d += ' M' + k + ' 0 Q' + (q * 0.55) + ' ' + (q * 0.2) + ' ' + (k * 0.95) + ' ' + (k * 0.3) + ' Q' + (q * 0.78) + ' ' + (q * 0.78) + ' ' + (k * 0.3) + ' ' + (k * 0.95) + ' Q' + (q * 0.2) + ' ' + (q * 0.55) + ' 0 ' + k;
    }
    return '<svg viewBox="0 0 100 100"><path d="' + d + '" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="1.6" stroke-linecap="round"/></svg>';
  })();

  function volador(fx, n, svg, clase, tmin, tmax, ymin, ymax, dmin, dmax) {
    veces(n, function () {
      var m = nodo('fx-murci ' + clase, { top: rnd(ymin, ymax) + 'vh', width: rnd(tmin, tmax) + 'px', animationDuration: rnd(dmin, dmax) + 's', animationDelay: -rnd(0, dmax) + 's' });
      m.innerHTML = svg;
      fx.appendChild(m);
    });
  }

  var FX = {
    nieve: function (fx) {
      veces(34, function () {
        var s = rnd(14, 34), n = nodo('p nieve', { left: rnd(0, 98) + '%', fontSize: s + 'px', animationDuration: rnd(6, 14) + 's', animationDelay: -rnd(0, 12) + 's' });
        n.textContent = '❄';
        fx.appendChild(n);
      });
    },
    'confeti-oro': function (fx) {
      veces(50, function (i) {
        var s = rnd(6, 12);
        fx.appendChild(nodo('p confeti', { left: rnd(0, 98) + '%', width: s + 'px', height: (s * 1.7) + 'px', background: ORO[i % ORO.length], boxShadow: '0 0 6px rgba(255,213,79,.7)', animationDuration: rnd(5, 11) + 's', animationDelay: -rnd(0, 11) + 's' }));
      });
      cae(fx, 12, '✦', 16, 30, 7, 13);
      fuegos(fx, 7, ['#FFD54F', '#FFFFFF', '#FF8AD1', '#8EE0FF', '#FFB300']);
    },
    serpentinas: function (fx) {
      veces(44, function (i) {
        fx.appendChild(nodo('p serp', { left: rnd(0, 98) + '%', width: rnd(4, 7) + 'px', height: rnd(40, 80) + 'px', background: SERPENTINAS[i % SERPENTINAS.length], animationDuration: rnd(6, 12) + 's', animationDelay: -rnd(0, 12) + 's' }));
      });
    },
    // Semana Santa: rayos de luz, palomas blancas que cruzan y hojitas de olivo.
    olivo: function (fx) {
      fx.appendChild(nodo('fx-rayos'));
      veces(14, function () {
        fx.appendChild(nodo('p hoja', { left: rnd(0, 96) + '%', animationDuration: rnd(14, 24) + 's', animationDelay: -rnd(0, 24) + 's', opacity: rnd(0.55, 0.9) }));
      });
      petalos(fx, 12, '');
      volador(fx, 6, PALOMA, 'paloma', 60, 100, 6, 62, 16, 26);
    },
    // Dia del Trabajador: engranajes girando, franja de seguridad y chispas de soldadura.
    engranajes: function (fx) {
      fx.appendChild(nodo('fx-peligro'));
      [[-9, 20, 30, 1, 14, 78, 62], [82, 36, 34, -1, 12, 80, 58], [-6, 62, 26, -1, 10, 72, 54], [78, 74, 22, 1, 9, 70, 52]].forEach(function (g, i) {
        var e = nodo('fx-engr', { left: g[0] + 'vw', top: g[1] + 'vh', width: g[2] + 'vw', maxWidth: (g[2] * 11) + 'px', animationDuration: (26 + i * 7) + 's', animationDirection: g[3] > 0 ? 'normal' : 'reverse' });
        e.innerHTML = engranaje(g[4], g[5], g[6]);
        fx.appendChild(e);
      });
      veces(26, function () {
        var s = rnd(4, 8);
        fx.appendChild(nodo('p chispa naranja', { left: rnd(0, 98) + '%', width: s + 'px', height: s + 'px', animationDuration: rnd(5, 11) + 's', animationDelay: -rnd(0, 11) + 's' }));
      });
    },
    // Glorias Navales: olas, un velero que cruza, gaviotas y burbujas.
    olas: function (fx) {
      fx.appendChild(nodo('fx-ola atras', { }));
      var b = nodo('fx-barco', { animationDelay: '-17s' });
      b.innerHTML = VELERO;
      fx.appendChild(b);
      fx.appendChild(nodo('fx-ola frente', { }));
      volador(fx, 5, GAVIOTA, 'gaviota', 36, 62, 3, 40, 11, 19);
      veces(14, function () {
        var s = rnd(8, 24);
        fx.appendChild(nodo('burbuja', { left: rnd(0, 97) + '%', width: s + 'px', height: s + 'px', animationDuration: rnd(7, 15) + 's', animationDelay: -rnd(0, 15) + 's' }));
      });
    },
    // Pueblos Indigenas: sol que sale, wiphalas colgando y chispas de oro.
    sol: function (fx) {
      fx.appendChild(nodo('fx-sol'));
      var fila = nodo('fx-banderas wiphalas');
      veces(8, function () {
        var w = nodo('bandera', { animationDuration: rnd(2.4, 3.8) + 's', animationDelay: -rnd(0, 3) + 's' });
        w.innerHTML = WIPHALA;
        fila.appendChild(w);
      });
      fx.appendChild(fila);
      veces(30, function () {
        var s = rnd(4, 9);
        fx.appendChild(nodo('p chispa', { left: rnd(0, 98) + '%', width: s + 'px', height: s + 'px', animationDuration: rnd(8, 16) + 's', animationDelay: -rnd(0, 16) + 's' }));
      });
    },
    cintas: function (fx) {
      papelitos(fx, 26, CINTAS, 6, 11);
      veces(10, function (i) {
        var izq = i % 2 === 0, base = rnd(0, 2.5);
        fx.appendChild(nodo('fx-cinta', { left: izq ? base + '%' : 'auto', right: izq ? 'auto' : base + '%', height: rnd(40, 78) + 'vh', width: rnd(8, 13) + 'px', background: CINTAS[i % CINTAS.length], animationDuration: rnd(2.6, 4.6) + 's', animationDelay: -rnd(0, 4) + 's' }));
      });
    },
    // Virgen de Ayquina: rayos dorados, velitas en los costados y rosas que caen.
    velitas: function (fx) {
      fx.appendChild(nodo('fx-rayos dorado'));
      veces(14, function (i) {
        var v = nodo('fx-vela', { left: (i % 2 === 0 ? rnd(1, 5) : rnd(93, 97)) + '%', bottom: rnd(4, 72) + 'vh', transform: 'scale(' + rnd(0.7, 1.3).toFixed(2) + ')' });
        v.appendChild(nodo('llamita', { animationDuration: rnd(0.9, 1.8) + 's', animationDelay: -rnd(0, 1.8) + 's' }));
        fx.appendChild(v);
      });
      petalos(fx, 14, 'rosa');
      petalos(fx, 14, 'roja');
    },
    // Fiestas Patrias: banderas, fuegos artificiales, volantines y papel picado.
    banderitas: function (fx) {
      var fila = nodo('fx-banderas');
      veces(10, function () {
        var b = nodo('bandera', { animationDuration: rnd(2.2, 3.6) + 's', animationDelay: -rnd(0, 3) + 's' });
        b.innerHTML = BANDERA;
        fila.appendChild(b);
      });
      fx.appendChild(fila);
      fuegos(fx, 6, ['#FF5A4F', '#FFFFFF', '#6FA8FF']);
      var cols = [['#D52B1E', '#fff', '#FFD54F'], ['#2F6BFF', '#fff', '#D52B1E'], ['#FFD54F', '#D52B1E', '#fff'], ['#fff', '#D52B1E', '#2F6BFF'], ['#D52B1E', '#2F6BFF', '#fff'], ['#43A047', '#FFD54F', '#fff']];
      veces(6, function (i) {
        var v = nodo('fx-volantin', { left: rnd(3, 86) + '%', top: rnd(9, 62) + '%', width: rnd(52, 88) + 'px', animationDuration: rnd(3.6, 6.4) + 's', animationDelay: -rnd(0, 6) + 's' });
        v.innerHTML = volantin(cols[i % cols.length]);
        fx.appendChild(v);
      });
      papelitos(fx, 40, ['#E8362A', '#FFFFFF', '#4F8DFF'], 7, 13);
    },
    // Halloween: luna llena, murcielagos con ojos rojos, aranas colgando y telaranas.
    murcielagos: function (fx) {
      fx.appendChild(nodo('fx-luna'));
      veces(14, function (i) {
        var cols = ['#F57C00', '#E65100', '#9C3FB5', '#FFB300'];
        fx.appendChild(nodo('p hoja', { left: rnd(0, 96) + '%', width: rnd(14, 22) + 'px', height: rnd(20, 30) + 'px', background: cols[i % cols.length], animationDuration: rnd(12, 20) + 's', animationDelay: -rnd(0, 20) + 's', opacity: rnd(0.7, 0.95) }));
      });
      ['izq', 'der'].forEach(function (lado) { var t = nodo('fx-tela ' + lado); t.innerHTML = TELA; fx.appendChild(t); });
      [['7%', 5.2], ['34%', 6.4], ['66%', 4.6]].forEach(function (a, i) {
        var s = nodo('fx-arana', { left: a[0], animationDuration: a[1] + 's', animationDelay: -(i * 1.7) + 's' });
        s.appendChild(nodo('hilo'));
        var b = nodo('cuerpo'); b.innerHTML = ARANA; s.appendChild(b);
        fx.appendChild(s);
      });
      volador(fx, 10, MURCIELAGO, 'cuco', 62, 112, 6, 66, 8, 15);
    }
  };

  /** Pone el efecto de fondo y el adorno del logo del tema (o los limpia si no hay tema). */
  function montar(tema, fx, orna) {
    fx.innerHTML = '';
    if (orna) { orna.innerHTML = ''; orna.className = 'orna'; }
    if (!tema) return;
    if (FX[tema.fx]) FX[tema.fx](fx);
    if (orna && ORN[tema.orn]) {
      var svg = ORN[tema.orn]();
      if (svg) { orna.innerHTML = svg; orna.className = 'orna orn-' + tema.orn; }
    }
  }

  /** Frase del pie del tema (texto fijo o calculada con la fecha de hoy). */
  function frase(tema) { return typeof tema.saludo === 'function' ? tema.saludo(chileHoy()) : tema.saludo; }

  window.TotemTemas = { temas: TEMAS, actual: actual, montar: montar, ventana: ventana, frase: frase };
})();
