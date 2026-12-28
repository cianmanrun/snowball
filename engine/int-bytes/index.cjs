// Adapter for the four unsigned-integer helpers consumed by SPL buffer-layout-utils.
// Use the SDK's JS BN implementation instead of a native binding.
const BN=require('bn.js');
function decode(b,order){
  if(!(b instanceof Uint8Array))throw TypeError('Expected bytes');
  return b.length?BigInt(new BN(b,order).toString(10)):0n;
}
function encode(v,size,order){
  if(typeof v!=='bigint'||v<0n||!Number.isSafeInteger(size)||size<1||size>32)throw RangeError('Invalid unsigned layout');
  return new BN(v.toString()).toArrayLike(Buffer,order,size);
}
exports.toBigIntLE=b=>decode(b,'le');
exports.toBigIntBE=b=>decode(b,'be');
exports.toBufferLE=(v,n)=>encode(v,n,'le');
exports.toBufferBE=(v,n)=>encode(v,n,'be');
