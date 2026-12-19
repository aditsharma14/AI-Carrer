const ApiError = require('../../lib/ApiError');
const resumeService = require('./resume.service');

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; body: any; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; title: any; status: any; source: any; createdAt: any; updatedAt: any; structuredData: any; }): void; new (): any; }; }; }} res
 */
async function createManual(req, res) {
  const resume = await resumeService.createManualResume(req.tenant.id, req.user.id, req.body);
  res.status(201).json(resume);
}

/**
 * @param {{ file: any; tenant: { id: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { jobId: string; resumeId: string; }): void; new (): any; }; }; }} res
 */
async function upload(req, res) {
  if (!req.file) throw ApiError.badRequest('No file uploaded — expected a "resume" field');
  const result = await resumeService.requestUpload(req.tenant.id, req.user.id, req.file);
  res.status(202).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; query: { cursor: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { items: any; nextCursor: string | null; }): void; new (): any; }; }; }} res
 */
async function list(req, res) {
  const page = await resumeService.listResumes(req.tenant.id, req.user.id, req.query);
  res.status(200).json(page);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { resumeId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; title: any; status: any; source: any; createdAt: any; updatedAt: any; structuredData: any; }): void; new (): any; }; }; }} res
 */
async function getOne(req, res) {
  const resume = await resumeService.getResume(req.tenant.id, req.user.id, req.params.resumeId);
  res.status(200).json(resume);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { resumeId: any; }; body: any; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; title: any; status: any; source: any; createdAt: any; updatedAt: any; structuredData: any; }): void; new (): any; }; }; }} res
 */
async function update(req, res) {
  const resume = await resumeService.updateResume(req.tenant.id, req.user.id, req.params.resumeId, req.body);
  res.status(200).json(resume);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { resumeId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; send: { (): void; new (): any; }; }; }} res
 */
async function remove(req, res) {
  await resumeService.deleteResume(req.tenant.id, req.user.id, req.params.resumeId);
  res.status(204).send();
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { resumeId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { suggestions: any; }): void; new (): any; }; }; }} res
 */
async function review(req, res) {
  const result = await resumeService.reviewResume(req.tenant.id, req.user.id, req.params.resumeId);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { resumeId: any; }; body: { jobId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { jobId: string; }): void; new (): any; }; }; }} res
 */
async function atsScore(req, res) {
  const result = await resumeService.requestAtsScore(req.tenant.id, req.user.id, req.params.resumeId, req.body.jobId);
  res.status(202).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: any): void; new (): any; }; }; }} res
 */
async function latestAtsScore(req, res) {
  const result = await resumeService.getLatestAtsScore(req.tenant.id, req.user.id);
  res.status(200).json(result);
}

module.exports = { createManual, upload, list, getOne, update, remove, review, atsScore, latestAtsScore };
