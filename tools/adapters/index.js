"use strict";
// Registri adapter per sumber. Sumber tanpa adapter di sini berarti jalurnya
// belum terbukti dari server ini; endpoint pemanggil wajib melapor jujur.
module.exports = {
  "ks-shinigami": require("./shinigami"),
  "ks-komiku": require("./komiku"),
  "ks-komikindo": require("./komikindo"),
  "ks-komikindomoe": require("./komikindomoe"),
};
