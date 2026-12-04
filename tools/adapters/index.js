"use strict";
// Registri adapter per sumber. Sumber tanpa adapter di sini berarti jalurnya
// belum terbukti dari server ini; endpoint pemanggil wajib melapor jujur.
module.exports = {
  "ks-shinigami": require("./shinigami"),
  "ks-komiku": require("./komiku"),
  "ks-komikindo": require("./komikindo"),
  "ks-komikindomoe": require("./komikindomoe"),
  "ks-kanzenin": require("./kanzenin"),
  "ks-shirodoujin": require("./shirodoujin"),
  "ks-xmanhwa": require("./xmanhwa"),
  "ks-kofiscans": require("./kofiscans"),
  "ks-kiryuu": require("./kiryuu"),
  "ks-komikcast": require("./komikcast"),
  "ks-mgkomik": require("./mgkomik"),
  "ks-mangadex": require("./mangadex"),
  "ks-mangareaderto": require("./mangareaderto"),
  "ks-lumoskomik": require("./lumoskomik"),
};
