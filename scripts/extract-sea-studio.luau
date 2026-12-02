local fs = require("@lune/fs")
local roblox = require("@lune/roblox")
local serde = require("@lune/serde")
local process = require("@lune/process")

local args = process.args
local offset = args[1] == "--" and 1 or 0
local inputPath, outputPath, studioId, studioName, studioDate, studioRank =
    args[1 + offset], args[2 + offset], args[3 + offset], args[4 + offset], args[5 + offset], args[6 + offset]
assert(inputPath and outputPath, "usage: extract-sea-studio.luau input.rbxl output.json id name date rank")

local dataModel = roblox.deserializePlace(fs.readFile(inputPath))
local controllersRoot = dataModel:GetService("ReplicatedStorage"):FindFirstChild("Controllers")
local controllerScripts = {}
if controllersRoot then
    for _, descendant in controllersRoot:GetDescendants() do
        if descendant.ClassName == "ModuleScript" or descendant.ClassName == "LocalScript" or descendant.ClassName == "Script" then
            table.insert(controllerScripts, descendant)
        end
    end
end
table.sort(controllerScripts, function(left, right) return left:GetFullName() < right:GetFullName() end)

local function clipped(value, limit)
    local text = tostring(value or ""):gsub("^%s+", ""):gsub("%s+$", ""):gsub("%s+", " ")
    if #text > limit then return string.sub(text, 1, limit) .. "…" end
    return text
end

local controllers = {}
for _, scriptObject in controllerScripts do
    local methods, properties, events, remoteUsages = {}, {}, {}, {}
    local lineNumber = 0
    local pendingComment = nil
    local source = tostring(scriptObject.Source or "")
    for line in string.gmatch(source .. "\n", "([^\n]*)\n") do
        lineNumber += 1
        local comment = line:match("^%s*%-%-%s*(.+)")
        if comment then
            pendingComment = clipped(comment, 300)
        else
            local memberDetected = false
            local name, arguments = line:match("^%s*function%s+([%w_%.:]+)%s*%(([^)]*)%)")
            local kind = "method"
            if not name then
                name, arguments = line:match("^%s*local%s+function%s+([%w_]+)%s*%(([^)]*)%)")
                kind = "local"
            end
            if not name then
                name, arguments = line:match("^%s*([%w_%.:]+)%s*=%s*function%s*%(([^)]*)%)")
                kind = "assigned"
            end
            if name then
                table.insert(methods, { name = name, args = clipped(arguments, 400), line = lineNumber, kind = kind, doc = pendingComment })
                memberDetected = true
            end

            if not line:find("function") then
                local propertyName, value = line:match("^%s*([%w_]+%.[%w_]+)%s*=%s*(.+)")
                local propertyKind = "field"
                if not propertyName then
                    propertyName, value = line:match("^%s*local%s+([A-Z][A-Z0-9_]*)%s*=%s*(.+)")
                    propertyKind = "local"
                end
                if propertyName then
                    table.insert(properties, { name = propertyName, value = clipped(value, 180), line = lineNumber, kind = propertyKind, doc = pendingComment })
                    memberDetected = true
                end
            end

            local eventTarget = line:match("([%w_%.:%[%]\"']+):Connect%s*%(")
            if eventTarget then
                table.insert(events, { name = eventTarget, signature = clipped(eventTarget .. ":Connect(callback)", 220), expression = clipped(line, 260), line = lineNumber, kind = "connection", doc = pendingComment })
                memberDetected = true
            end
            local signal = line:match("^%s*([%w_]+%.[%w_]+)%s*=%s*[%w_%.:]+%.new%s*%(")
            if signal and (line:find("Signal") or line:find("Event")) then
                table.insert(events, { name = signal, signature = signal, line = lineNumber, kind = "signal", doc = pendingComment })
                memberDetected = true
            end

            local target, action = line:match("([%w_%.:%[%]\"']+):([%w_]+)%s*%(")
            if target and (action == "FireServer" or action == "InvokeServer" or action == "FireClient" or action == "InvokeClient") then
                local quoted = line:match("[\"']([%w_%- ]+)[\"']")
                table.insert(remoteUsages, { name = quoted or target, target = target, action = action, expression = clipped(line, 280), line = lineNumber, kind = "remote", doc = pendingComment })
                memberDetected = true
            end
            local observed = line:match("([%w_%.:%[%]\"']+%.OnClientEvent):Connect%s*%(")
            if observed then
                table.insert(remoteUsages, { name = observed, target = observed, action = "OnClientEvent", expression = clipped(line, 280), line = lineNumber, kind = "remote", doc = pendingComment })
                memberDetected = true
            end
            if line:match("%S") and not memberDetected then pendingComment = nil end
        end
    end
    table.insert(controllers, {
        path = scriptObject:GetFullName(), className = scriptObject.ClassName,
        sourceLength = #source, methods = methods, properties = properties,
        events = events, remoteUsages = remoteUsages,
    })
end

local remoteClasses = { RemoteEvent = true, RemoteFunction = true, UnreliableRemoteEvent = true, UnreliableRemoteFunction = true }
local remotes = {}
for _, descendant in dataModel:GetDescendants() do
    if remoteClasses[descendant.ClassName] then
        table.insert(remotes, { path = descendant:GetFullName(), className = descendant.ClassName })
    end
end
table.sort(remotes, function(left, right) return left.path < right.path end)

local record = {
    type = "studio",
    studio = { id = studioId, name = studioName, date = studioDate, rank = tonumber(studioRank) },
    controllers = controllers,
    remotes = remotes,
}
fs.writeFile(outputPath, serde.encode("json", record))
print(string.format("%s: %d contrôleurs, %d remotes", studioDate, #controllers, #remotes))
