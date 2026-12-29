'use strict';
// Objective 85, TRD 85-02 (GW-02): hand-built schemas for the flat-schema lint tests. Every builder returns a fresh
// object, so a test may mutate what it gets. The "flat" ones are the shape the gateway sends; each "bad" one breaks
// exactly one rule, and the rule is in the builder's name.

const ACTIONS = ['click', 'type', 'scroll', 'back', 'done'];

/** A navigation step: an enum, a node id and some text. Flat. */
function flatAction() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['action', 'node_id', 'text'],
    properties: {
      action: { type: 'string', enum: [...ACTIONS], description: 'what to do next' },
      node_id: { type: 'string', description: 'the node to act on' },
      text: { type: 'string' },
    },
  };
}

/** The refuter's keep-or-drop shape (the shipped schema adds only $id and prose). Flat. */
function flatVerdict() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['decision', 'reason', 'confidence'],
    properties: {
      decision: { type: 'string', enum: ['keep', 'drop'] },
      reason: { type: 'string', minLength: 1 },
      confidence: { type: 'number', minimum: 0 },
    },
  };
}

/** A flat schema with an array of scalars. */
function flatWithArray() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'tags'],
    properties: {
      summary: { type: 'string' },
      tags: { type: 'array', items: { type: 'string', enum: ['bug', 'style', 'security', 'perf'] } },
    },
  };
}

/** A property that is itself an object. */
function nestedObject() {
  const schema = flatAction();
  schema.required.push('target');
  schema.properties.target = {
    type: 'object',
    additionalProperties: false,
    required: ['x'],
    properties: { x: { type: 'integer' } },
  };
  return schema;
}

/** An array whose items are objects. */
function arrayOfObjects() {
  const schema = flatAction();
  schema.required.push('steps');
  schema.properties.steps = {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: { action: { type: 'string' } },
    },
  };
  return schema;
}

/** An array whose items are arrays. */
function arrayOfArrays() {
  const schema = flatAction();
  schema.required.push('grid');
  schema.properties.grid = { type: 'array', items: { type: 'array', items: { type: 'integer' } } };
  return schema;
}

/** A property with anyOf: the construct that crashes the server's grammar builder. */
function nestedAnyOf() {
  const schema = flatAction();
  schema.required.push('choice');
  schema.properties.choice = { anyOf: [{ type: 'string' }, { type: 'integer' }] };
  return schema;
}

/** A valid flat object with a combinator at the top: refused too, the rule is no combinators anywhere. */
function topAnyOf() {
  const schema = flatAction();
  schema.anyOf = [{ required: ['node_id'] }, { required: ['text'] }];
  return schema;
}

/** A property with oneOf. */
function withOneOf() {
  const schema = flatAction();
  schema.required.push('value');
  schema.properties.value = { oneOf: [{ type: 'string' }, { type: 'number' }] };
  return schema;
}

/** A valid flat object with allOf at the top. */
function withAllOf() {
  const schema = flatAction();
  schema.allOf = [{ required: ['action'] }];
  return schema;
}

/** $ref into $defs: both are refused. */
function withRef() {
  const schema = flatAction();
  schema.$defs = { id: { type: 'string' } };
  schema.properties.node_id = { $ref: '#/$defs/id' };
  return schema;
}

/** A nullable property written as a type union. */
function typeUnion() {
  const schema = flatAction();
  schema.required.push('note');
  schema.properties.note = { type: ['string', 'null'] };
  return schema;
}

/** The root does not say additionalProperties: false. */
function openObject() {
  const schema = flatAction();
  delete schema.additionalProperties;
  return schema;
}

/** One property is not listed in required. */
function notAllRequired() {
  const schema = flatAction();
  schema.required = ['action', 'node_id'];
  return schema;
}

/** `maximum` is a keyword json-schema-lite silently ignores. */
function unenforcedKeyword() {
  const schema = flatAction();
  schema.required.push('score');
  schema.properties.score = { type: 'integer', minimum: 0, maximum: 10 };
  return schema;
}

/** An enum with no values. */
function emptyEnum() {
  const schema = flatAction();
  schema.properties.action.enum = [];
  return schema;
}

module.exports = {
  flatAction,
  flatVerdict,
  flatWithArray,
  nestedObject,
  arrayOfObjects,
  arrayOfArrays,
  nestedAnyOf,
  topAnyOf,
  withOneOf,
  withAllOf,
  withRef,
  typeUnion,
  openObject,
  notAllRequired,
  unenforcedKeyword,
  emptyEnum,
};
