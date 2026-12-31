import API from './client';
export const getLibroDiario = (params) => API.get('/reports/libro-diario/', { params });
