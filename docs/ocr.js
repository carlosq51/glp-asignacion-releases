// OCR de la versión web (en Android lo hace ML Kit). Recorta la franja central
// de la foto, que es la que se ve dentro del recuadro azul, la pasa a grises y
// la lee con Tesseract.js. Tesseract (~3 MB más el idioma) se descarga recién
// la primera vez que se abre el OCR y luego queda en la caché del navegador.
(function () {
  var TESSERACT = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  var worker = null;

  function cargarScript(src) {
    return new Promise(function (ok, mal) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = ok;
      s.onerror = function () { mal(new Error('No se pudo descargar el OCR')); };
      document.head.appendChild(s);
    });
  }

  function obtenerWorker() {
    if (!worker) {
      worker = (window.Tesseract ? Promise.resolve() : cargarScript(TESSERACT))
        .then(function () { return Tesseract.createWorker('eng'); })
        .then(function (w) {
          return w.setParameters({
            tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-./ ',
            tessedit_pageseg_mode: '6',
          }).then(function () { return w; });
        })
        .catch(function (e) { worker = null; throw e; });
    }
    return worker;
  }

  function cargarImagen(url) {
    return new Promise(function (ok, mal) {
      var img = new Image();
      img.onload = function () { ok(img); };
      img.onerror = function () { mal(new Error('Foto ilegible')); };
      img.src = url;
    });
  }

  // Recorta lo que el usuario ve dentro del recuadro: la vista previa llena la
  // pantalla con object-fit: cover (se pierde un borde de la foto) y el
  // recuadro mide 85 % del ancho y 100 px de alto en el centro. Se toma algo
  // más alto (160 px) por si la serie no queda bien centrada; las expresiones
  // regulares de Dart eligen la serie dentro del texto.
  function recortar(img) {
    var w = img.naturalWidth, h = img.naturalHeight;
    var v = document.querySelector('video');
    var cw = v && v.clientWidth, ch = v && v.clientHeight;
    var sw, sh;
    if (cw && ch) {
      var k = Math.max(cw / w, ch / h);      // escala de object-fit: cover
      sw = Math.min(w, (cw * 0.85) / k);
      sh = Math.min(h, 160 / k);
    } else {
      sw = w * 0.85;
      sh = h * 0.30;
    }
    var sx = (w - sw) / 2, sy = (h - sh) / 2;
    var escala = Math.max(1, 1400 / sw);
    var c = document.createElement('canvas');
    c.width = Math.round(sw * escala);
    c.height = Math.round(sh * escala);
    var g = c.getContext('2d');
    g.filter = 'grayscale(1) contrast(1.4)';
    g.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c;
  }

  window.glpOcr = function (url) {
    return Promise.all([obtenerWorker(), cargarImagen(url)]).then(function (r) {
      return r[0].recognize(recortar(r[1]));
    }).then(function (res) {
      try { URL.revokeObjectURL(url); } catch (e) {}
      return (res.data && res.data.text) || '';
    });
  };
})();
