const asyncHandler = require('../utils/asyncHandler');
const { scopeInstitution } = require('../utils/institutionScope');
const requestService = require('../services/request.service');

const institutionFor = (req) => scopeInstitution(req, {}).institution;

exports.create = asyncHandler(async (req, res) => {
  const request = await requestService.createDraft({
    institution: institutionFor(req),
    assetId: req.body.assetId,
    requester: req.user._id,
    note: req.body.note,
  });
  res.status(201).json(request);
});

exports.list = asyncHandler(async (req, res) => {
  const data = await requestService.listRequests({ institution: institutionFor(req) });
  res.json({ data });
});

exports.listMine = asyncHandler(async (req, res) => {
  const data = await requestService.listMine({
    institution: institutionFor(req),
    requester: req.user._id,
  });
  res.json({ data });
});

exports.submit = asyncHandler(async (req, res) => {
  const request = await requestService.submitRequest({
    requestId: req.params.id,
    institution: institutionFor(req),
    requester: req.user._id,
  });
  res.json(request);
});

exports.approve = asyncHandler(async (req, res) => {
  const request = await requestService.reviewRequest({
    requestId: req.params.id,
    institution: institutionFor(req),
    actor: req.user,
    decision: 'approved',
  });
  res.json(request);
});

exports.reject = asyncHandler(async (req, res) => {
  const request = await requestService.reviewRequest({
    requestId: req.params.id,
    institution: institutionFor(req),
    actor: req.user,
    decision: 'rejected',
    comments: req.body.comments,
  });
  res.json(request);
});

exports.fulfill = asyncHandler(async (req, res) => {
  const result = await requestService.fulfillRequest({
    requestId: req.params.id,
    institution: institutionFor(req),
    actor: req.user,
  });
  res.json(result);
});
