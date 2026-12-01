import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const leafShape = new THREE.Shape();
leafShape.moveTo(0, 0);
leafShape.bezierCurveTo(.115, .32, -.51, .50, -.48, .70);
leafShape.quadraticCurveTo(-.27, .73, -.35, .86);
leafShape.quadraticCurveTo(-.12, .87, -.20, .99);
leafShape.bezierCurveTo(.15, .91, .36, .80, .32, .59);
leafShape.quadraticCurveTo(.46, .54, .43, .45);
leafShape.bezierCurveTo(.32, .22, .16, .10, 0, 0);

const form = new THREE.ExtrudeGeometry(leafShape, { depth:.20, bevelEnabled:true, bevelSize:.066,
  bevelThickness:.061, bevelSegments:2, curveSegments:4 });

const point = (x,y,z=.008) => new THREE.Vector3(x,y,z);
function tendril(path, radius, high) {
  const curve = new THREE.CatmullRomCurve3(path.map(node=>point(...node)));
  return new THREE.TubeGeometry(curve, high?26:15, radius, high?6:5);
}
function leaf(x,y,length,angle,width) {
  const result = form.clone();
  result.scale(length*width,length,length*.66);
  result.rotateZ(angle);
  result.translate(x,y,.002);
  return result;
}
function curling(x,y,length,sign,high) {
  const path=[];
  for(let i=0;i<=13;i++){
    const a=i/13*Math.PI*1.8;
    const r=length*(1-i/16);
    path.push([x+sign*Math.cos(a)*r,y+Math.sin(a)*r,.009]);
  }
  return tendril(path,.0035,high);
}
function makeSprig(center, direction, high) {
  const bound = .44;
  const motif = [tendril([[center-.5*bound,.286],[center-.30*bound,.286],
    [center-.08*bound,.315],[center+.16*bound,.337],[center+.49*bound,.318]], .0066, high)];
  for (let i=0;i<5;i++){
    const dx=(i-2)*.079;
    const y=.317+dx*.135;
    motif.push(leaf(center+dx,y,.071+(i%3)*.013,(-.90-i*.083)*direction,.74));
    motif.push(leaf(center+dx+.022,y-.007,.071+((i+1)%3)*.010,(-2.51+i*.15)*direction,.62));
  }
  motif.push(curling(center-.205,.288,.033,-1,high),curling(center+.205,.327,.037,1,high));
  motif.push(leaf(center-.014,.305,.061,.15,.60));
  return motif;
}

function combine(items) {
  const nonIndexed = items.map(geometry=>geometry.index?geometry.toNonIndexed():geometry);
  const result=mergeGeometries(nonIndexed);
  for(const geometry of new Set([...items,...nonIndexed])) geometry.dispose();
  return result;
}

export function pedestalRelief(material, compact) {
  const items = [];
  const radius=1.012;
  const centers=[-.87,.87,-1.33,1.33,-1.81,1.81,-2.31,2.31,-2.81,2.81];
  for (const center of centers) items.push(...makeSprig(center,center<0?-1:1,!compact));
  const geometry=combine(items);
  const position=geometry.attributes.position;
  for(let i=0;i<position.count;i++){
    const theta=position.getX(i)/radius;
    const r=radius+position.getZ(i);
    position.setXYZ(i,Math.sin(theta)*r,position.getY(i),Math.cos(theta)*r);
  }
  geometry.computeVertexNormals();
  const result=new THREE.Mesh(geometry,material);
  result.name='cast-acanthus-relief';
  return result;
}

export function frameRelief(material) {
  const branches=[];
  for (const side of [-1,1]){
    const x=side*.553;
    for(const y of [-.742,.652]){
      const sign=y>0?-1:1;
      branches.push(tendril([[x+side*.031,y+.040*sign],[x,y],[x-side*.068,y-.021*sign],
        [x-side*.114,y+.005*sign]],.0047,true));
      for(let i=0;i<4;i++) {
        branches.push(leaf(x+side*(.020-i*.041),y+i*.006*sign,.048-(i%2)*.009,(.65+i*.18)*side,.88));
      }
      branches.push(curling(x-side*.055,y-.019*sign,.021,side,true));
    }
  }
  const result=new THREE.Mesh(combine(branches),material);
  result.position.z=.065;
  result.name='gilt-corner-engraving';
  return result;
}
