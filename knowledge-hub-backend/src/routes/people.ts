import { Router } from 'express';
import { getDb } from '../db/db.js';
import { deletePerson, getPerson, importPeople, savePerson } from '../services/people.js';
import { HTTP_STATUS } from '../config/constants.js';
import { getPersonRelationships, savePersonRelationships } from '../services/companies.js';
import { addAgendaItem, listAgenda, removeAgendaItem, setAgendaItemRaised } from '../services/personAgenda.js';
import { searchPeople } from '../services/directory.js';

const records = Router();
records.get('/:id/relationships', (req, res, next) => {
  void getPersonRelationships(getDb(), req.params['id']).then(data => { res.json({ success: true, data }); }).catch(next);
});
records.put('/:id/relationships', (req, res, next) => {
  void savePersonRelationships(getDb(), req.params['id'], req.body).then(data => { res.json({ success: true, data }); }).catch(next);
});
// "To raise": the running agenda for this person.
records.get('/:id/agenda', (req, res, next) => {
  void listAgenda(getDb(), req.params['id']).then(data => { res.json({ success: true, data }); }).catch(next);
});
records.post('/:id/agenda', (req, res, next) => {
  const body = req.body as { text?: unknown } | undefined;
  void addAgendaItem(getDb(), req.params['id'], body?.text, 'richard')
    .then(data => { res.status(HTTP_STATUS.CREATED).json({ success: true, data }); }).catch(next);
});
records.patch('/:id/agenda/:itemId', (req, res, next) => {
  const body = req.body as { raised?: unknown } | undefined;
  void setAgendaItemRaised(getDb(), req.params['id'], req.params['itemId'], body?.raised)
    .then(data => { res.json({ success: true, data }); }).catch(next);
});
records.delete('/:id/agenda/:itemId', (req, res, next) => {
  void removeAgendaItem(getDb(), req.params['id'], req.params['itemId'])
    .then(() => { res.json({ success: true, data: { deleted: true } }); }).catch(next);
});
records.post('/import', (req, res, next) => {
  const body: unknown = req.body;
  const people = body && typeof body === 'object' && 'people' in body ? body.people : undefined;
  void importPeople(getDb(), people).then(data => { res.json({ success: true, data }); }).catch(next);
});
records.get('/:id', (req, res, next) => {
  void getPerson(getDb(), req.params['id']).then(data => { res.json({ success: true, data }); }).catch(next);
});
records.post('/', (req, res, next) => {
  void savePerson(getDb(), req.body).then(data => { res.status(HTTP_STATUS.CREATED).json({ success: true, data }); }).catch(next);
});
records.put('/:id', (req, res, next) => {
  void savePerson(getDb(), req.body, req.params['id']).then(data => { res.json({ success: true, data }); }).catch(next);
});
records.delete('/:id', (req, res, next) => {
  void deletePerson(getDb(), req.params['id'])
    .then(() => { res.json({ success: true, data: { deleted: true } }); }).catch(next);
});

export function createPeopleRouter(search: typeof searchPeople = searchPeople): Router {
  const router = Router();
  router.get('/', (req, res, next) => {
    void search(getDb(), req.query['q']).then(data => { res.json({ success: true, data }); }).catch(next);
  });
  return router.use(records);
}

export const peopleRouter = createPeopleRouter();
