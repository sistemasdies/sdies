import API from './client';

export const getIdiomas    = ()       => API.get('/idiomas/');
export const createIdioma  = (data)   => API.post('/idiomas/', data);
export const updateIdioma  = (codigo, data) => API.patch(`/idiomas/${encodeURIComponent(codigo)}/`, data);
export const deleteIdioma  = (codigo) => API.delete(`/idiomas/${encodeURIComponent(codigo)}/`);
export const activarIdioma = (codigo) => API.post(`/idiomas/${encodeURIComponent(codigo)}/activar/`);
