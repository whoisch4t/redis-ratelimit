export const BUCKET_LUA = `
local key = KEYS[1]
local cap = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])

local data = redis.call("HMGET", key, "tokens", "ts")
local tokens = tonumber(data[1])
local ts = tonumber(data[2])

if tokens == nil then
  tokens = cap
  ts = now
else
  local elapsed = math.max(0, now - ts) / 1000
  tokens = math.min(cap, tokens + elapsed * rate)
  ts = now
end

local allowed = 0
local retryAfter = 0

if tokens >= cost then
  allowed = 1
  tokens = tokens - cost
else
  retryAfter = math.ceil(((cost - tokens) / rate) * 1000)
end

local ttl = math.max(1, math.ceil((cap / rate) * 1000))
redis.call("HSET", key, "tokens", tostring(tokens), "ts", tostring(ts))
redis.call("PEXPIRE", key, ttl)

local resetMs = math.ceil(((cap - tokens) / rate) * 1000)
return { allowed, math.floor(tokens), retryAfter, resetMs }
`.trim();
