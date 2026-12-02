// Called only with the disclosure projection of a verified approved snapshot.
// The trusted repository reader accepts exact version IDs, never URLs or UI bytes.
import {createHash} from "node:crypto";
import {assertEngagement as assert,boundedText} from "../src/lib/engagement-domain.js";

export const engagementWordFigureLimits=Object.freeze({figures:8,sourceBytes:3*1024*1024,totalBytes:6*1024*1024,dimension:8192,pixels:20_000_000});
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const sha=value=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const types=new Map([["image/png","png"],["image/jpeg","jpg"]]);
const crcTable=Array.from({length:256},(_,value)=>{for(let bit=0;bit<8;bit++)value=value&1?0xedb88320^value>>>1:value>>>1;return value>>>0;});
function crc(bytes){let value=0xffffffff;for(const byte of bytes)value=crcTable[(value^byte)&255]^value>>>8;return(value^0xffffffff)>>>0;}
function dimensions(bytes,extension){
  let width,height;
  if(extension==="png"){
    assert(bytes.length>=45&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),"The retained PNG figure has an invalid image signature.",422);
    let offset=8,chunks=0,pixels=false,ended=false;
    while(offset<bytes.length){
      assert(++chunks<=4096&&offset+12<=bytes.length,"The retained PNG figure has invalid bounded chunks.",422);
      const size=bytes.readUInt32BE(offset),end=offset+12+size,type=bytes.subarray(offset+4,offset+8).toString("latin1");
      assert(end<=bytes.length&&/^[A-Za-z]{4}$/.test(type)&&crc(bytes.subarray(offset+4,end-4))===bytes.readUInt32BE(end-4),"The retained PNG figure has an invalid image chunk or checksum.",422);
      if(chunks===1){assert(type==="IHDR"&&size===13,"The retained PNG figure requires its original image header.",422);width=bytes.readUInt32BE(offset+8);height=bytes.readUInt32BE(offset+12);const depth=bytes[offset+16],color=bytes[offset+17];assert(({0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]})[color]?.includes(depth)&&bytes[offset+18]===0&&bytes[offset+19]===0&&bytes[offset+20]<=1,"The retained PNG image header is unsupported.",422);}
      else assert(type!=="IHDR","The retained PNG figure has duplicate image headers.",422);
      assert(!["acTL","fcTL","fdAT"].includes(type),"Use a static retained PNG figure rather than an animated image.",422);
      if(type==="IDAT"&&size)pixels=true;
      if(type==="IEND"){assert(size===0&&end===bytes.length,"The retained PNG figure has trailing or invalid image data.",422);ended=true;}
      offset=end;
    }
    assert(ended&&pixels,"The retained PNG figure is incomplete.",422);
  }else{
    assert(bytes.length>=12&&bytes[0]===255&&bytes[1]===216&&bytes.at(-2)===255&&bytes.at(-1)===217,"The retained JPEG figure has an invalid image signature.",422);
    let offset=2,segments=0,scan=false;
    while(offset<bytes.length-2){
      assert(++segments<=4096&&bytes[offset++]===255,"The retained JPEG figure has an invalid bounded marker.",422);
      while(bytes[offset]===255)offset++;
      const marker=bytes[offset++];assert(offset+2<=bytes.length,"The retained JPEG figure is incomplete.",422);
      const size=bytes.readUInt16BE(offset);assert(size>=2&&offset+size<=bytes.length-2,"The retained JPEG figure has an invalid segment.",422);
      if([192,193,194].includes(marker)){assert(!width&&size>=8&&bytes[offset+2]===8,"The retained JPEG image header is unsupported.",422);height=bytes.readUInt16BE(offset+3);width=bytes.readUInt16BE(offset+5);assert([1,3,4].includes(bytes[offset+7])&&size===8+3*bytes[offset+7],"The retained JPEG figure has an invalid frame.",422);}
      else assert(![195,197,198,199,201,202,203,205,206,207].includes(marker),"Use a baseline or progressive retained JPEG figure.",422);
      offset+=size;if(marker===218){scan=true;break;}
    }
    assert(width&&scan&&offset<bytes.length-2,"The retained JPEG figure is missing its frame or image scan.",422);
  }
  assert(Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>0&&height>0&&width<=engagementWordFigureLimits.dimension&&height<=engagementWordFigureLimits.dimension&&width*height<=engagementWordFigureLimits.pixels,"The retained figure exceeds the bounded image dimensions or 20 million pixel limit.",413);
  return {width,height};
}
function caption(source,link,index){
  const fields=[`Figure ${index+1}. ${boundedText(source.title||source.filename,"Figure title",{required:true,max:2000})}`,`Section: ${boundedText(link.sectionLabel,"Figure section",{required:true,max:500})}`];
  if(link.note)fields.push(boundedText(link.note,"Figure caption note",{max:10000}));
  fields.push(`Original: ${boundedText(source.filename,"Figure filename",{required:true,max:1000})}; version ${source.id}; SHA256 ${source.sha256}; ${source.size} bytes.`);
  for(const[key,label,max]of [["crs","CRS",2000],["sourceDate","Spatial source date",64],["coverage","Coverage",4000],["transformations","Processing history",8000],["limitations","Spatial limitations",4000]])if(source.spatial?.[key])fields.push(`${label}: ${boundedText(source.spatial[key],`Figure ${label}`,{max})}`);
  if(source.attribution)fields.push(`Attribution: ${boundedText(source.attribution,"Figure attribution",{max:4000})}`);
  fields.push("Embedded as an image. Any editable GIS geometry remains in its separately retained source dataset.");
  return fields.join("\n");
}

export async function readEngagementWordFigures(snapshot,{readVersion}={}){
  const sources=new Map((snapshot.sourceVersions||[]).map(source=>[source.id,source])),selected=[];
  for(const link of snapshot.documentLinks||[]){
    if(link.status!=="active"||link.restrictedAvailable)continue;
    const source=sources.get(link.sourceVersionId);if(!source||source.restrictedAvailable||!types.has(source.mediaType))continue;
    assert(typeof source.id==="string"&&source.id.length<=192&&sha(source.sha256)&&link.sourceSha256===source.sha256,"The linked figure differs from its exact approved source version and SHA256.",409);
    assert(source.availability==="available"&&Number.isSafeInteger(source.size)&&source.size>0&&source.size<=engagementWordFigureLimits.sourceBytes,"Use an available retained figure of at most 3 MiB.",413);
    selected.push({source,link,extension:types.get(source.mediaType)});
  }
  assert(selected.length<=engagementWordFigureLimits.figures,"Embed at most eight section-linked figures in one Word report.",413);
  const unique=new Map(selected.map(row=>[row.source.id,row.source]));
  assert([...unique.values()].reduce((total,source)=>total+source.size,0)<=engagementWordFigureLimits.totalBytes,"Retained Word figure originals exceed the 6 MiB aggregate limit.",413);
  if(!selected.length)return {figures:[],warnings:[]};
  if(typeof readVersion!=="function")return {figures:[],warnings:["Linked PNG/JPEG originals are not embedded: this export has no trusted retained-original reader. The exact section source references remain recorded."]};
  const retained=new Map(),figures=[];
  for(const row of selected){
    let image=retained.get(row.source.id);
    if(!image){
      const original=await readVersion(row.source.id),value=original?.bytes??original;
      assert(value instanceof Uint8Array&&value.byteLength===row.source.size,"The figure original differs from its approved retained byte length.",409);
      const bytes=Buffer.from(value);assert(hash(bytes)===row.source.sha256,"The figure original differs from its approved retained SHA256.",409);
      image={bytes,...dimensions(bytes,row.extension),mediaName:`figure-${retained.size+1}.${row.extension}`,mediaType:row.source.mediaType};retained.set(row.source.id,image);
    }
    figures.push({...image,sectionLabel:row.link.sectionLabel,caption:caption(row.source,row.link,figures.length)});
  }
  return {figures,warnings:[]};
}
