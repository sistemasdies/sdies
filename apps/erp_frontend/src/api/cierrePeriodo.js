import API from './client';

export const generarCierrePeriodo = (data) =>
  API.post('/movicont/cierre-periodo/propuesta/', data);

export const exportarCierrePeriodo = (data) =>
  API.post('/movicont/cierre-periodo/exportar/', data);
