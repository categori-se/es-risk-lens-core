// Empty preview interfaces; users supply their own permitted materials.
export const demoSimulationNotice="Demonstration materials are not bundled.";
export function demoWorkspaceContext(){return {account:null,projects:[],user:{},selectedProjectId:""};}
export function demoWorkRecords(){return {sourceReview:[],agreements:[],transactions:[],lifecycle:[],oversight:[],monitoring:[],documents:[],findings:[],actions:[],reports:[],publications:[]};}
export function demoPublicationContent(){return {title:"No demonstration content bundled",subtitle:"",summary:demoSimulationNotice,authors:[],sections:[]};}
