"use strict";
const {MongoClient}=require("mongodb");
const {validMaxBiome}=require("./Biomes");
const toggles=["AutoEggs","AutoSell","AutoFuse","AutoOpen","AutoPlace","AutoPapillon","AutoIndex"];
const ranges=["AutoEggs","AutoSell","AutoFuse","AutoOpen","AutoPlace"];
function validateSettings(input){
 if(!input||typeof input!=="object"||Array.isArray(input))throw Error("Invalid client settings");
 const result={};
 const requestedIdle=input.IdleMode??(input.AutoTreadmill===false?"None":"Treadmill");
 const idleMode=requestedIdle==="Fishing"?"AlienLagoon":requestedIdle==="Tundra"?"DragonWorld":requestedIdle;
 if(!["None","Treadmill","AlienLagoon","DragonWorld"].includes(idleMode))throw Error("Invalid idle mode");
 if(input.AutoTreadmill!==undefined&&typeof input.AutoTreadmill!=="boolean")throw Error("Invalid AutoTreadmill");
 result.IdleMode=idleMode;
 result.AutoTreadmill=idleMode==="Treadmill";
 const maximum=input.AutoEggsMaxBiome===undefined?"All":input.AutoEggsMaxBiome;
 if(!validMaxBiome(maximum))throw Error("Invalid maximum biome");
 result.AutoEggsMaxBiome=maximum;
 for(const key of ["AutoPlotUpgrade","AutoTreadmillUpgrade","AutoSkyfall","AutoStormGlass","GroupMode","AutoCosmicEclipse","AutoSlickRick","AutoTurkeyRampage","AutoTundra","AutoStormRush"]){if(input[key]!==undefined&&typeof input[key]!=="boolean")throw Error("Invalid "+key);result[key]=input[key]??(key==="GroupMode"||key==="AutoTurkeyRampage"||key==="AutoTundra");}
 const help=input.AutoHelp??false,helpMin=input.AutoHelpMin??2e9,favorites=input.HelpFavorites??"";
 if(typeof help!=="boolean"||typeof helpMin!=="number"||!Number.isFinite(helpMin)||helpMin<0||helpMin>1e33||typeof favorites!=="string"||favorites.length>1100)throw Error("Invalid help settings");
 const names=favorites.split(/[,;\s]+/).filter(Boolean);
 if(names.length>50||names.some(name=>!(/^[A-Za-z0-9_]{3,20}$/).test(name)))throw Error("Invalid help favorites");
 const seen=new Set();result.HelpFavorites=names.filter(name=>{const key=name.toLowerCase();if(seen.has(key))return false;seen.add(key);return true;}).join(", ");
 result.AutoHelp=help;result.AutoHelpMin=helpMin;
 if(input.AutoMutations!==undefined&&typeof input.AutoMutations!=="boolean")throw Error("Invalid AutoMutations");
 result.AutoMutations=input.AutoMutations===true;
 const animalEnabled=input.AutoSellAnimals??false,animalMin=input.AutoSellAnimalsMin??0,animalMax=input.AutoSellAnimalsMax??2e9;
 if(typeof animalEnabled!=='boolean'||typeof animalMin!=='number'||typeof animalMax!=='number'||!Number.isFinite(animalMin)||!Number.isFinite(animalMax)||animalMin<0||animalMax>1e33||animalMin>animalMax)throw Error('Invalid animal sale settings');
 result.AutoSellAnimals=animalEnabled;result.AutoSellAnimalsMin=animalMin;result.AutoSellAnimalsMax=animalMax;
 for(const id of ['Boss','Scrambled','Enchanted','Nitro','Spectral','Musical','Alien','DarkMatter','Blacklisted','Copper','Thunderous','GreatBloom','Maple']){
  const prefix='Mutation'+id,enabled=input[prefix+'Enabled']??false,min=input[prefix+'Min']??0,attempts=input[prefix+'Attempts']??1;
  if(typeof enabled!=='boolean'||typeof min!=='number'||!Number.isFinite(min)||min<0||min>1e33||!Number.isSafeInteger(attempts)||attempts<1||attempts>100)throw Error('Invalid mutation settings');
  result[prefix+'Enabled']=enabled;result[prefix+'Min']=min;result[prefix+'Attempts']=attempts;
 }
 for(const key of toggles){if(typeof input[key]!=="boolean")throw Error("Invalid setting "+key);result[key]=input[key];}
 for(const key of ranges){
  for(const suffix of ["Min","Max"]){const value=input[key+suffix];if(typeof value!=="number"||!Number.isFinite(value)||value<0||value>1e33)throw Error("Invalid setting "+key+suffix);result[key+suffix]=value;}
  if(result[key+"Min"]>result[key+"Max"])throw Error("Invalid settings range");
 }
 return result;
}
function createClientSettings({uri=process.env.MONGODB_URI,database=process.env.MONGODB_DB||"autosae",clientFactory=uri=>new MongoClient(uri,{serverSelectionTimeoutMS:5000})}={}){
 const rows=new Map(),pending=new Map(),listeners=new Set();
 let client,collection,running,timer,closed=false;
 function schedule(){if(!uri||closed||timer)return;timer=setTimeout(()=>{timer=null;void flush();},collection?300:30000);timer.unref();}
 async function persist(){
  if(!uri)return;
  try{
   if(!collection){
    client=clientFactory(uri);await client.connect();collection=client.db(database).collection("client_settings");
    await collection.createIndex({userId:1},{unique:true});
    for(const row of await collection.find({},{projection:{_id:0}}).toArray())if(!rows.has(row.userId))rows.set(row.userId,row);
    for(const fn of listeners)fn();
   }
   const batch=[...pending.values()];
   if(batch.length){await collection.bulkWrite(batch.map(row=>({updateOne:{filter:{userId:row.userId},update:{$set:row},upsert:true}})),{ordered:false});for(const row of batch)if(pending.get(row.userId)===row)pending.delete(row.userId);}
  }catch{collection=null;if(client)await client.close().catch(()=>{});client=null;schedule();}
 }
 function flush(){if(running)return running;running=persist().finally(()=>{running=null;if(pending.size)schedule();});return running;}
 if(uri)void flush();
 return {
  accept(identity,message){
   if(message.version!==1||typeof message.sessionId!=="string"||!message.sessionId.length||message.sessionId.length>100||!Number.isSafeInteger(message.revision)||message.revision<1)throw Error("Invalid settings snapshot");
   if(message.fishingActive!==undefined&&typeof message.fishingActive!=="boolean")throw Error("Invalid fishing activity");
   if(message.automationActive!==undefined&&typeof message.automationActive!=="boolean")throw Error("Invalid automation status");
   if(message.automationEnabled!==undefined&&typeof message.automationEnabled!=="boolean")throw Error("Invalid automation mode");
   if(message.automationReason!==undefined&&(typeof message.automationReason!=="string"||message.automationReason.length>240))throw Error("Invalid automation reason");
   if(message.visitedJobIds!==undefined&&(!Array.isArray(message.visitedJobIds)||message.visitedJobIds.length>500||message.visitedJobIds.some(id=>typeof id!=="string"||!id.length||id.length>128)))throw Error("Invalid visited servers");
   // Roblox encodes an empty Luau table as [], even for map-shaped data.
   const rawMissing=message.missingCategories;
   const missing=Array.isArray(rawMissing)&&rawMissing.length===0?{}:rawMissing??{};
   if(!missing||typeof missing!=="object"||Array.isArray(missing)||Object.keys(missing).length>5000||Object.entries(missing).some(([key,value])=>!key.length||key.length>160||value!==true))throw Error("Invalid missing index");
   const options=validateSettings(message.options),old=rows.get(identity.userId);
   if(old?.sessionId===message.sessionId&&old.revision>=message.revision)return false;
   const row={userId:identity.userId,playerName:identity.name,placeId:identity.placeId,jobId:identity.jobId,sessionId:message.sessionId,revision:message.revision,at:new Date().toISOString(),fishingActive:message.fishingActive===true,automationActive:message.automationActive===true,automationEnabled:message.automationEnabled??message.automationActive===true,automationReason:message.automationReason||null,visitedJobIds:[...new Set(message.visitedJobIds||[])],missingCategories:{...missing},options};
   rows.set(row.userId,row);pending.set(row.userId,row);schedule();return true;
  },
  get:userId=>rows.get(userId),
  findByUsername:name=>[...rows.values()].filter(row=>row.playerName?.toLowerCase()===name.toLowerCase()).sort((a,b)=>b.at.localeCompare(a.at))[0],
  storage:()=>collection?"mongodb":uri?"mongodb-pending":"memory",
  onReady(fn){listeners.add(fn);return()=>listeners.delete(fn);},
  async close(){closed=true;clearTimeout(timer);await flush();if(client)await client.close().catch(()=>{});}
 };
}
module.exports={createClientSettings,validateSettings};

