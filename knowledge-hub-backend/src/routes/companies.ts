import { Router } from 'express';
import { getDb } from '../db/db.js';
import { companyPeople, getCompany, saveCompany } from '../services/companies.js';
import { HTTP_STATUS } from '../config/constants.js';
import { searchCompanies } from '../services/directory.js';

const records = Router();
records.get('/:id/people', (req, res, next) => {
  void companyPeople(getDb(), req.params['id']).then(data => { res.json({ success: true, data }); }).catch(next);
});
records.get('/:id', (req, res, next) => {
  void getCompany(getDb(), req.params['id']).then(data => { res.json({ success: true, data }); }).catch(next);
});
records.post('/', (req, res, next) => {
  void saveCompany(getDb(), req.body).then(data => { res.status(HTTP_STATUS.CREATED).json({ success: true, data }); }).catch(next);
});
records.put('/:id', (req, res, next) => {
  void saveCompany(getDb(), req.body, req.params['id']).then(data => { res.json({ success: true, data }); }).catch(next);
});

export function createCompaniesRouter(search: typeof searchCompanies = searchCompanies): Router {
  const router = Router();
  router.get('/', (req, res, next) => {
    void search(getDb(), req.query['q']).then(data => { res.json({ success: true, data }); }).catch(next);
  });
  return router.use(records);
}

export const companiesRouter = createCompaniesRouter();
