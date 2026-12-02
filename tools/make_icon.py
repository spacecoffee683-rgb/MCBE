from PIL import Image, ImageDraw

SIZE = 128
img = Image.new('RGBA', (SIZE, SIZE), (16, 42, 67, 255))
d = ImageDraw.Draw(img)

# 蓝图网格
for i in range(0, SIZE, 16):
    d.line([(i, 0), (i, SIZE)], fill=(38, 82, 120, 255), width=1)
    d.line([(0, i), (SIZE, i)], fill=(38, 82, 120, 255), width=1)

# 等距方块
top = [(64, 30), (98, 48), (64, 66), (30, 48)]
left = [(30, 48), (64, 66), (64, 100), (30, 82)]
right = [(98, 48), (64, 66), (64, 100), (98, 82)]
d.polygon(top, fill=(120, 200, 255, 255), outline=(210, 240, 255, 255))
d.polygon(left, fill=(60, 140, 210, 255), outline=(190, 225, 255, 255))
d.polygon(right, fill=(85, 170, 235, 255), outline=(210, 240, 255, 255))

# 核对勾
d.line([(48, 60), (58, 72), (84, 42)], fill=(120, 255, 170, 255), width=6)

img.save(r'D:\workplace\blueprint-plus\pack\pack_icon.png')
print('icon ok', img.size)
