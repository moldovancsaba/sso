// In-memory stand-in for the parts of the MongoDB driver the route tests touch.
// Supports equality, $in, $nin, $ne, $gt, $gte, $lt, $lte, $exists, $and, $or and dotted paths.

function getPath(doc, path) {
  return path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), doc)
}

function cmp(a, b) {
  if (a instanceof Date) a = a.getTime()
  if (b instanceof Date) b = b.getTime()
  return a < b ? -1 : a > b ? 1 : 0
}

function eq(a, b) {
  if (a instanceof Date || b instanceof Date) return cmp(a, b) === 0
  if (a && typeof a === 'object' && typeof a.equals === 'function') return a.equals(b)
  return a === b || (a == null && b == null)
}

function matchValue(value, cond) {
  if (cond && typeof cond === 'object' && !(cond instanceof Date) && Object.keys(cond).some((k) => k.startsWith('$'))) {
    return Object.entries(cond).every(([op, arg]) => {
      switch (op) {
        case '$in': return arg.some((x) => (Array.isArray(value) ? value.some((v) => eq(v, x)) : eq(value, x)))
        case '$nin': return !arg.some((x) => eq(value, x))
        case '$ne': return !eq(value, arg)
        case '$gt': return value != null && cmp(value, arg) > 0
        case '$gte': return value != null && cmp(value, arg) >= 0
        case '$lt': return value != null && cmp(value, arg) < 0
        case '$lte': return value != null && cmp(value, arg) <= 0
        case '$exists': return arg ? value !== undefined : value === undefined
        case '$type': return arg === 'string' ? typeof value === 'string' : true
        case '$not': return !matchValue(value, arg)
        default: throw new Error(`fakeDb: unsupported operator ${op}`)
      }
    })
  }
  if (Array.isArray(value) && !Array.isArray(cond)) return value.some((v) => eq(v, cond))
  return eq(value, cond)
}

export function matches(doc, filter = {}) {
  return Object.entries(filter).every(([key, cond]) => {
    if (key === '$and') return cond.every((f) => matches(doc, f))
    if (key === '$or') return cond.some((f) => matches(doc, f))
    return matchValue(getPath(doc, key), cond)
  })
}

function setPath(doc, path, value) {
  const keys = path.split('.')
  let target = doc
  for (const k of keys.slice(0, -1)) {
    if (target[k] == null || typeof target[k] !== 'object') target[k] = {}
    target = target[k]
  }
  target[keys[keys.length - 1]] = value
}

function unsetPath(doc, path) {
  const keys = path.split('.')
  let target = doc
  for (const k of keys.slice(0, -1)) {
    if (target[k] == null) return
    target = target[k]
  }
  delete target[keys[keys.length - 1]]
}

function applyUpdate(doc, update, isInsert = false) {
  for (const [op, fields] of Object.entries(update)) {
    if (op === '$set') for (const [k, v] of Object.entries(fields)) setPath(doc, k, v)
    else if (op === '$unset') for (const k of Object.keys(fields)) unsetPath(doc, k)
    else if (op === '$setOnInsert') { if (isInsert) for (const [k, v] of Object.entries(fields)) setPath(doc, k, v) }
    else if (op === '$inc') for (const [k, v] of Object.entries(fields)) setPath(doc, k, (getPath(doc, k) || 0) + v)
    else if (op === '$push') for (const [k, v] of Object.entries(fields)) setPath(doc, k, [...(getPath(doc, k) || []), v])
    else throw new Error(`fakeDb: unsupported update ${op}`)
  }
}

let idCounter = 0
function project(doc, projection) {
  if (!projection) return structuredClone(doc)
  const include = Object.entries(projection).filter(([, v]) => v).map(([k]) => k)
  const exclude = Object.entries(projection).filter(([, v]) => !v).map(([k]) => k)
  let out
  if (include.length) {
    out = {}
    for (const k of include) if (getPath(doc, k) !== undefined) setPath(out, k, structuredClone(getPath(doc, k)))
    if (!exclude.includes('_id') && doc._id !== undefined) out._id = doc._id
  } else {
    out = structuredClone(doc)
    for (const k of exclude) unsetPath(out, k)
  }
  return out
}

export class FakeCollection {
  constructor(name) {
    this.name = name
    this.docs = []
    this.indexes = []
    this.calls = []
  }

  _log(op, ...args) { this.calls.push({ op, args }) }

  async findOne(filter = {}, options = {}) {
    this._log('findOne', filter)
    let hits = this.docs.filter((x) => matches(x, filter))
    if (options.sort) {
      const [[k, dir]] = Object.entries(options.sort)
      hits = hits.sort((a, b) => cmp(getPath(a, k), getPath(b, k)) * dir)
    }
    return hits[0] ? project(hits[0], options.projection) : null
  }

  find(filter = {}, options = {}) {
    this._log('find', filter)
    let result = this.docs.filter((x) => matches(x, filter))
    const cursor = {
      project: (p) => { options = { ...options, projection: p }; return cursor },
      sort: (s) => {
        const [[k, dir]] = Object.entries(s)
        result = [...result].sort((a, b) => cmp(getPath(a, k), getPath(b, k)) * dir)
        return cursor
      },
      limit: (n) => { result = result.slice(0, n); return cursor },
      toArray: async () => result.map((d) => project(d, options.projection)),
      [Symbol.asyncIterator]: async function* () { for (const d of result) yield project(d, options.projection) },
    }
    return cursor
  }

  async countDocuments(filter = {}) {
    return this.docs.filter((x) => matches(x, filter)).length
  }

  async insertOne(doc) {
    this._log('insertOne', doc)
    const stored = structuredClone(doc)
    if (stored._id === undefined) stored._id = `fake-${++idCounter}`
    for (const idx of this.indexes.filter((i) => i.options?.unique)) {
      const keys = Object.keys(idx.spec)
      if (this.docs.some((d) => keys.every((k) => eq(getPath(d, k), getPath(stored, k))))) {
        const err = new Error('E11000 duplicate key error')
        err.code = 11000
        throw err
      }
    }
    this.docs.push(stored)
    doc._id = stored._id
    return { acknowledged: true, insertedId: stored._id }
  }

  async updateOne(filter, update, options = {}) {
    this._log('updateOne', filter, update)
    const d = this.docs.find((x) => matches(x, filter))
    if (!d) {
      if (options.upsert) {
        const fresh = {}
        for (const [k, v] of Object.entries(filter)) if (!k.startsWith('$') && (typeof v !== 'object' || v === null)) setPath(fresh, k, v)
        applyUpdate(fresh, update, true)
        await this.insertOne(fresh)
        return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 }
      }
      return { matchedCount: 0, modifiedCount: 0 }
    }
    applyUpdate(d, update)
    return { matchedCount: 1, modifiedCount: 1 }
  }

  async updateMany(filter, update) {
    this._log('updateMany', filter, update)
    const hit = this.docs.filter((x) => matches(x, filter))
    for (const d of hit) applyUpdate(d, update)
    return { matchedCount: hit.length, modifiedCount: hit.length }
  }

  async findOneAndUpdate(filter, update, options = {}) {
    this._log('findOneAndUpdate', filter, update)
    const d = this.docs.find((x) => matches(x, filter))
    if (!d) return null
    const before = structuredClone(d)
    applyUpdate(d, update)
    return structuredClone(options.returnDocument === 'after' ? d : before)
  }

  async deleteOne(filter) {
    this._log('deleteOne', filter)
    const i = this.docs.findIndex((x) => matches(x, filter))
    if (i >= 0) this.docs.splice(i, 1)
    return { deletedCount: i >= 0 ? 1 : 0 }
  }

  async deleteMany(filter) {
    this._log('deleteMany', filter)
    const before = this.docs.length
    this.docs = this.docs.filter((x) => !matches(x, filter))
    return { deletedCount: before - this.docs.length }
  }

  async createIndex(spec, options = {}) {
    this.indexes.push({ spec, options })
    return Object.keys(spec).join('_')
  }

  async indexes_() { return this.indexes }
}

export class FakeDb {
  constructor() { this.collections = new Map() }

  collection(name) {
    if (!this.collections.has(name)) this.collections.set(name, new FakeCollection(name))
    return this.collections.get(name)
  }

  async command() { return { ok: 1 } }
}

export function createResponse() {
  return {
    headers: {},
    statusCode: 200,
    body: undefined,
    redirectUrl: null,
    writableEnded: false,
    setHeader(name, value) { this.headers[name] = value; return this },
    getHeader(name) { return this.headers[name] },
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; this.writableEnded = true; return this },
    send(body) { this.body = body; this.writableEnded = true; return this },
    end(body) { if (body !== undefined) this.body = body; this.writableEnded = true; return this },
    redirect(code, url) {
      if (typeof code === 'string') { url = code; code = 302 }
      this.statusCode = code
      this.redirectUrl = url
      this.writableEnded = true
      return this
    },
  }
}
