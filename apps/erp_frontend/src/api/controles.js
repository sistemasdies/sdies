import API from './client';

export const getControles  = ()     => API.get('/controles/');
export const saveControles = (data) => API.patch('/controles/', data);
