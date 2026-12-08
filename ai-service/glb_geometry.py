import json
import struct

import numpy as np

DTYPES = {5121: "<u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}


def local_transform(node):
    if "matrix" in node:
        return np.asarray(node["matrix"], dtype=np.float64).reshape((4, 4), order="F")
    x, y, z, w = node.get("rotation", (0, 0, 0, 1))
    matrix = np.eye(4)
    matrix[:3, :3] = [
        [1 - 2*(y*y + z*z), 2*(x*y - z*w), 2*(x*z + y*w)],
        [2*(x*y + z*w), 1 - 2*(x*x + z*z), 2*(y*z - x*w)],
        [2*(x*z - y*w), 2*(y*z + x*w), 1 - 2*(x*x + y*y)],
    ]
    matrix[:3, :3] *= node.get("scale", (1, 1, 1))
    matrix[:3, 3] = node.get("translation", (0, 0, 0))
    return matrix


def extract_glb_geometry(content):
    json_size, = struct.unpack_from("<I", content, 12)
    document = json.loads(content[20:20 + json_size])
    binary = memoryview(content)[28 + json_size:]

    def read(view_id, offset, count, dtype, width, allow_stride):
        view = document["bufferViews"][view_id]
        dtype = np.dtype(dtype)
        step = dtype.itemsize * width
        stride = view.get("byteStride", step) if allow_stride else step
        end = offset + (count - 1) * stride + step
        if count < 1 or count > 3000000 or offset < 0 or stride < step or end > view["byteLength"]:
            raise ValueError("GLB accessor is outside its buffer view.")
        return np.ndarray((count, width), dtype, buffer=binary,
                          offset=view.get("byteOffset", 0) + offset, strides=(stride, dtype.itemsize))

    def accessor(index, width):
        entry = document["accessors"][index]
        dtype = DTYPES[entry["componentType"]]
        count = entry["count"]
        if not 0 < count <= 3000000:
            raise ValueError("GLB accessor exceeds the static-rendering limit.")
        if "bufferView" in entry:
            values = read(entry["bufferView"], entry.get("byteOffset", 0), count, dtype, width, True)
        else:
            values = np.zeros((count, width), dtype=dtype)
        if entry.get("sparse"):
            sparse = entry["sparse"]
            indices, data = sparse["indices"], sparse["values"]
            positions = read(indices["bufferView"], indices.get("byteOffset", 0), sparse["count"],
                             DTYPES[indices["componentType"]], 1, False).ravel()
            values = values.copy()
            values[positions] = read(data["bufferView"], data.get("byteOffset", 0), sparse["count"], dtype, width, False)
        return values

    roots = document["scenes"][document.get("scene", 0)].get("nodes", [])
    pending = [(index, np.eye(4)) for index in roots]
    vertices, triangles = [], []
    offset = 0
    while pending:
        index, parent = pending.pop()
        node = document["nodes"][index]
        world = parent @ local_transform(node)
        pending.extend((child, world) for child in node.get("children", []))
        if "mesh" not in node:
            continue
        for primitive in document["meshes"][node["mesh"]]["primitives"]:
            # Skinning/morph deformation must not be inferred from the undeformed base mesh.
            if "skin" in node or primitive.get("targets"):
                raise ValueError("Static CLIP rendering does not evaluate skin or morph deformation.")
            points = accessor(primitive["attributes"]["POSITION"], 3)
            faces = accessor(primitive["indices"], 1).ravel() if "indices" in primitive else np.arange(len(points))
            if offset + len(points) > 500000 or np.max(faces) >= len(points):
                raise ValueError("GLB exceeds the static-rendering geometry limits.")
            positions = points @ world[:3, :3].T + world[:3, 3]
            if not np.isfinite(positions).all():
                raise ValueError("GLB contains invalid transformed positions.")
            vertices.append(positions)
            triangles.append(faces.reshape((-1, 3)).astype(np.int64) + offset)
            offset += len(points)
    return np.concatenate(vertices), np.concatenate(triangles)
