const repo = require('../repositories/songSuggestion.repo');

exports.create = (suggestion) => repo.create(suggestion);
exports.list = () => repo.findAll();
exports.remove = (id) => repo.delete(id);
